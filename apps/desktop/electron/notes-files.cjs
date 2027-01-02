'use strict'

/**
 * Plain-text notes folders (e.g. an iA Writer library): list the note files in
 * a directory and open one in an editor.
 *
 * Deliberately narrow, because the renderer picks the paths: listing returns
 * regular files with a note extension only (never directories, dotfiles, backups
 * or anything else), and opening refuses anything that is not such a file —
 * `shell.openPath` would happily launch an app bundle or script otherwise.
 * `fs` / `shell` / `execFile` are injectable so this is testable without Electron.
 */

const fs = require('node:fs')
const path = require('node:path')
const { resolveDirectoryForIpc, resolveReadableFileForIpc } = require('./hardening.cjs')
const { characters, edited, join, othersByLine, safeAuthor, split } = require('./note-authorship.cjs')

const NOTE_EXTENSIONS = new Set(['.md', '.markdown', '.mdx', '.txt', '.text'])
const NOTES_STAT_CONCURRENCY = 16
const NOTES_LIST_LIMIT = 500
// A library can be large (and iCloud-backed): bound how deep and how much we walk.
const NOTES_MAX_DEPTH = 6
const NOTES_SCAN_LIMIT = 4000
const SKIPPED_DIRS = new Set(['node_modules'])
// #tags are read from the text itself; a note bigger than this is listed without tags.
const TAGS_MAX_BYTES = 512 * 1024
const TAGS_MAX_PER_NOTE = 40

const isNoteName = name => !name.startsWith('.') && NOTE_EXTENSIONS.has(path.extname(name).toLowerCase())

const FENCE = /^[ \t]*(```|~~~)/
const INLINE_CODE = /`[^`\n]*`/g
// A link to the note `Plans #work` does not give its tag to the note it stands in.
const NOTE_LINK = /\[\[[^[\]\n]*\]\]/g
// A tag starts at a word boundary: `#ai`, `(#ai)`, not `C#`, not a URL fragment (`a.com/#x`)
// and not a markdown heading (`# Title` has a space after the hash).
const TAG = /(?:^|[\s([{"'«„—-])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu

/**
 * `#tags` written in a note's text, lowercased, unique, in order of appearance.
 * Code (fenced blocks and `inline`) and the names in `[[links]]` are ignored, and so are all-digit tags
 * (`#12` is an issue number, not a topic).
 */
function extractTags(text) {
  const found = new Set()
  let fenced = false

  for (const rawLine of String(text).split(/\r?\n/)) {
    if (FENCE.test(rawLine)) {
      fenced = !fenced

      continue
    }

    if (fenced) continue

    for (const match of rawLine.replace(INLINE_CODE, ' ').replace(NOTE_LINK, ' ').matchAll(TAG)) {
      const tag = match[1].replace(/[-/]+$/, '').toLowerCase()

      if (tag && !/^\d+$/.test(tag)) found.add(tag)
      if (found.size >= TAGS_MAX_PER_NOTE) return [...found]
    }
  }

  return [...found]
}

// Re-reading every note on each refresh would be slow on a big (iCloud) library: remember the
// tags of a file until its mtime/size change.
const tagCache = new Map()

/** `#tags` and the others (the model, a colleague) who wrote in the note. */
async function readMarks(note, fsImpl) {
  const hit = tagCache.get(note.path)

  if (hit && hit.mtimeMs === note.mtimeMs && hit.size === note.size) return hit.marks

  let marks = { authors: [], tags: [] }

  if (note.size <= TAGS_MAX_BYTES) {
    try {
      const { authors, text } = split(await fsImpl.promises.readFile(note.path, 'utf8'))

      marks = { authors: [...new Set((authors ?? []).filter(Boolean))], tags: extractTags(text) }
    } catch {
      // Unreadable right now (mid-sync): listed without tags, retried on the next refresh.
      return marks
    }
  }

  tagCache.set(note.path, { marks, mtimeMs: note.mtimeMs, size: note.size })

  return marks
}

async function attachTags(notes, fsImpl) {
  let next = 0

  const worker = async () => {
    while (next < notes.length) {
      const note = notes[next++]

      Object.assign(note, await readMarks(note, fsImpl))
    }
  }

  await Promise.all(Array.from({ length: Math.min(NOTES_STAT_CONCURRENCY, notes.length) }, worker))
}

/**
 * Note files under `dirPath`, subfolders included (iA Writer libraries are
 * organised in folders), newest first. Each entry carries its `folder` relative
 * to the root ('' for the root itself). Hidden folders, symlinked folders (no
 * loops) and `node_modules` are not entered; the walk is bounded by depth and by
 * the number of files looked at, and `truncated` says when either cap cut the list.
 */
async function listNotesForIpc(dirPath, options = {}) {
  const fsImpl = options.fs || fs
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : NOTES_LIST_LIMIT
  const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : NOTES_MAX_DEPTH
  const scanLimit = Number.isInteger(options.scanLimit) && options.scanLimit > 0 ? options.scanLimit : NOTES_SCAN_LIMIT
  let root

  try {
    ;({ resolvedPath: root } = await resolveDirectoryForIpc(dirPath, { fs: fsImpl, purpose: 'Notes folder' }))
  } catch (error) {
    return { notes: [], truncated: false, error: error?.code || 'read-error' }
  }

  try {
    const found = []
    let scanCapped = false
    const queue = [{ dir: root, depth: 0 }]

    while (queue.length && !scanCapped) {
      const { dir, depth } = queue.shift()
      let dirents

      try {
        dirents = await fsImpl.promises.readdir(dir, { withFileTypes: true })
      } catch (error) {
        if (dir === root) throw error

        continue // an unreadable subfolder is skipped, not fatal
      }

      for (const d of dirents) {
        if (d.isDirectory()) {
          if (depth < maxDepth && !d.name.startsWith('.') && !SKIPPED_DIRS.has(d.name)) {
            queue.push({ dir: path.join(dir, d.name), depth: depth + 1 })
          }
        } else if (d.isFile() && isNoteName(d.name)) {
          if (found.length >= scanLimit) {
            scanCapped = true
            break
          }

          found.push({ name: d.name, full: path.join(dir, d.name) })
        }
      }
    }

    const notes = []
    let next = 0

    const worker = async () => {
      while (next < found.length) {
        const { name, full } = found[next++]

        try {
          const stat = await fsImpl.promises.stat(full)

          if (stat.isFile()) {
            const folder = path.relative(root, path.dirname(full)).split(path.sep).join('/')

            notes.push({ name, path: full, folder, size: stat.size, mtimeMs: stat.mtimeMs })
          }
        } catch {
          // A file that vanished (or is mid-sync) is simply not listed.
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(NOTES_STAT_CONCURRENCY, found.length) }, worker))
    notes.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))

    const listed = notes.slice(0, limit)

    await attachTags(listed, fsImpl)

    return { notes: listed, truncated: scanCapped || notes.length > limit }
  } catch (error) {
    return { notes: [], truncated: false, error: error?.code || 'read-error' }
  }
}

/** Resolve `filePath` to a real note file, or throw. */
async function resolveNoteForIpc(filePath, options = {}) {
  const { realPath } = await resolveReadableFileForIpc(filePath, { fs: options.fs, purpose: 'Open note' })

  if (!isNoteName(path.basename(realPath)) && !isNoteName(path.basename(String(filePath)))) {
    throw new Error('Only note files (.md, .markdown, .mdx, .txt, .text) can be opened.')
  }

  return realPath
}

/**
 * Open a note. `app: 'ia-writer'` asks iA Writer explicitly (macOS); anything
 * else (or any failure of the explicit app) uses the system default for the file.
 */
async function openNoteForIpc(filePath, options = {}) {
  const real = await resolveNoteForIpc(filePath, options)
  const platform = options.platform || process.platform

  if (options.app === 'ia-writer' && platform === 'darwin' && options.execFile) {
    try {
      await new Promise((resolve, reject) =>
        options.execFile('open', ['-a', 'iA Writer', real], error => (error ? reject(error) : resolve()))
      )

      return { ok: true, app: 'ia-writer' }
    } catch {
      // iA Writer not installed / not launchable: fall back to the default app.
    }
  }

  const error = await options.shell.openPath(real)

  return error ? { ok: false, error } : { ok: true, app: 'default' }
}

// Editing is only offered for notes this size or smaller (the same bound the search index uses).
const NOTE_EDIT_MAX_BYTES = 2 * 1024 * 1024

/**
 * The full text of a note for the editor. Line endings are normalised to `\n` (a textarea does
 * that anyway) and the original style is reported as `eol`, so a CRLF file is written back as
 * CRLF. Never truncates: a note too big to edit is an error, not a silently cut text. The block that says who wrote
 * what is not part of the text; `authors` names the others in each line.
 */
async function readNoteTextForIpc(filePath, options = {}) {
  const real = await resolveNoteForIpc(filePath, options)
  const fsImpl = options.fs || fs
  const stat = await fsImpl.promises.stat(real)

  if (stat.size > NOTE_EDIT_MAX_BYTES) {
    throw new Error(`This note is too large to edit here (${Math.round(stat.size / 1024)} KB).`)
  }

  const raw = await fsImpl.promises.readFile(real, 'utf8')
  const eol = raw.includes('\r\n') ? 'crlf' : 'lf'
  const { authors, text } = split(raw)
  const plain = eol === 'crlf' ? text.replace(/\r\n/g, '\n') : text

  return { authors: authors ? othersByLine(plain, authors) : [], text: plain, eol, mtimeMs: stat.mtimeMs, size: stat.size }
}

/**
 * Write the editor's text back. `expectedMtimeMs` is the modification time the editor loaded (or
 * last saved): if the file changed on disk since (iCloud sync, iA Writer, the agent), nothing is
 * written and `conflict: true` is returned so the UI can ask instead of overwriting. `steps` are earlier versions of
 * the text since the last save and who made each (a model's edit that was accepted); the rest is the user's.
 */
async function writeNoteTextForIpc(filePath, text, expectedMtimeMs, eol, options = {}) {
  if (typeof text !== 'string') {
    throw new Error('Note text must be a string.')
  }

  const real = await resolveNoteForIpc(filePath, options)
  const fsImpl = options.fs || fs
  const inStyle = value => (eol === 'crlf' ? value.replace(/\r?\n/g, '\r\n') : value)

  const steps = [...(Array.isArray(options.steps) ? options.steps : []), { text, who: null }]
    .filter(step => typeof step?.text === 'string')
    .map(step => ({ text: inStyle(step.text), who: safeAuthor(step.who) }))

  const data = edited(await fsImpl.promises.readFile(real, 'utf8'), steps)

  if (Buffer.byteLength(data, 'utf8') > NOTE_EDIT_MAX_BYTES) {
    throw new Error('This note is too large to save from here.')
  }

  const before = await fsImpl.promises.stat(real)

  if (Number.isFinite(expectedMtimeMs) && Math.abs(before.mtimeMs - expectedMtimeMs) > 1) {
    return { ok: false, conflict: true, mtimeMs: before.mtimeMs }
  }

  await fsImpl.promises.writeFile(real, data, 'utf8')

  return { ok: true, mtimeMs: (await fsImpl.promises.stat(real)).mtimeMs }
}

// The questions a user approved for training on a note (the learn button) live beside it, in a hidden folder
// that iA Writer and the notes list never show: `<note folder>/.learn/<file name>.json`. The training pipeline
// (gb10-repo, native/train/notes) reads them. The renderer only names the note; the path is built here.
const LEARN_DIR = '.learn'
const LEARN_MAX_QUESTIONS = 50
const LEARN_TEXT_MAX = 500
const LEARN_STYLES = new Set(['explicit', 'implicit'])

const learnFileOf = real => path.join(path.dirname(real), LEARN_DIR, `${path.basename(real)}.json`)

function cleanLearnQuestions(raw) {
  if (!Array.isArray(raw)) {
    throw new Error('Questions must be a list.')
  }

  if (raw.length > LEARN_MAX_QUESTIONS) {
    throw new Error(`At most ${LEARN_MAX_QUESTIONS} questions per note.`)
  }

  return raw.map(item => {
    const question = String(item?.question ?? '').trim()
    const key = String(item?.key ?? '').trim()

    if (!question || !key || question.length > LEARN_TEXT_MAX || key.length > LEARN_TEXT_MAX) {
      throw new Error('Every question needs a question and a key, each at most 500 characters.')
    }

    return { question, key, style: LEARN_STYLES.has(item?.style) ? item.style : 'implicit' }
  })
}

/** The approved questions of a note: `{ questions, approved }`, or `{ questions: [] }` when there are none. */
async function readLearnForIpc(filePath, options = {}) {
  const real = await resolveNoteForIpc(filePath, options)
  const fsImpl = options.fs || fs

  try {
    const data = JSON.parse(await fsImpl.promises.readFile(learnFileOf(real), 'utf8'))

    return { questions: cleanLearnQuestions(data?.questions ?? []), approved: String(data?.approved ?? '') }
  } catch (error) {
    if (error?.code === 'ENOENT') return { questions: [] }
    throw new Error(`The approved questions of this note cannot be read: ${error?.message ?? error}`)
  }
}

/** Save the approved questions (none: the file is removed). Written to a temporary file first, then renamed. */
async function writeLearnForIpc(filePath, questions, options = {}) {
  const real = await resolveNoteForIpc(filePath, options)
  const fsImpl = options.fs || fs
  const kept = cleanLearnQuestions(questions)
  const target = learnFileOf(real)

  if (kept.length === 0) {
    await fsImpl.promises.rm(target, { force: true })

    return { ok: true, count: 0 }
  }

  const today = (options.now ? options.now() : new Date()).toISOString().slice(0, 10)
  const body = JSON.stringify({ note: path.basename(real), approved: today, questions: kept }, null, 1) + '\n'

  await fsImpl.promises.mkdir(path.dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  await fsImpl.promises.writeFile(temp, body, 'utf8')
  await fsImpl.promises.rename(temp, target)

  return { ok: true, count: kept.length }
}

// A new note's name: a Latin stem plus ".md". The renderer proposes the stem, the main process does
// not trust it: path separators, dots at the ends, control characters and over-long names are cleaned.
const NEW_NOTE_STEM_MAX = 80

function safeNoteStem(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, NEW_NOTE_STEM_MAX)
    .trim()

  return cleaned || 'note'
}

/**
 * Create `<stem>.md` with `text` in the notes folder `dirPath` and return where it went. Never
 * overwrites: an existing name gets " 2", " 3"… and the file is opened exclusively, so even a file
 * that appears between the check and the write is not replaced. Only inside the folder itself. `options.author` signs
 * a text the user did not write: an answer of the model, an article.
 */
async function createNoteForIpc(dirPath, stem, text, options = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('There is no text to save.')
  }

  if (Buffer.byteLength(text, 'utf8') > NOTE_EDIT_MAX_BYTES) {
    throw new Error('This text is too large to save as a note.')
  }

  const fsImpl = options.fs || fs
  const { realPath: dir } = await resolveDirectoryForIpc(dirPath, { fs: fsImpl, purpose: 'Notes folder' })
  const base = safeNoteStem(stem)
  const plain = text.endsWith('\n') ? text : `${text}\n`
  const body = join(plain, new Array(characters(plain).length).fill(safeAuthor(options.author)))

  for (let n = 1; n <= 200; n++) {
    const name = n === 1 ? `${base}.md` : `${base} ${n}.md`
    const target = path.join(dir, name)

    try {
      await fsImpl.promises.writeFile(target, body, { encoding: 'utf8', flag: 'wx' })

      return { ok: true, name, path: target }
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
  }

  throw new Error('Could not find a free file name.')
}

async function revealNoteForIpc(filePath, options = {}) {
  const real = await resolveNoteForIpc(filePath, options)

  options.shell.showItemInFolder(real)

  return { ok: true }
}

module.exports = {
  NOTE_EXTENSIONS,
  createNoteForIpc,
  extractTags,
  isNoteName,
  listNotesForIpc,
  openNoteForIpc,
  readLearnForIpc,
  readNoteTextForIpc,
  revealNoteForIpc,
  writeLearnForIpc,
  writeNoteTextForIpc
}
