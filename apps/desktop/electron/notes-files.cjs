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

const NOTE_EXTENSIONS = new Set(['.md', '.markdown', '.mdx', '.txt', '.text'])
const NOTES_STAT_CONCURRENCY = 16
const NOTES_LIST_LIMIT = 300

const isNoteName = name => !name.startsWith('.') && NOTE_EXTENSIONS.has(path.extname(name).toLowerCase())

async function listNotesForIpc(dirPath, options = {}) {
  const fsImpl = options.fs || fs
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : NOTES_LIST_LIMIT
  let resolved

  try {
    ;({ resolvedPath: resolved } = await resolveDirectoryForIpc(dirPath, { fs: fsImpl, purpose: 'Notes folder' }))
  } catch (error) {
    return { notes: [], truncated: false, error: error?.code || 'read-error' }
  }

  try {
    const dirents = await fsImpl.promises.readdir(resolved, { withFileTypes: true })
    const names = dirents.filter(d => d.isFile() && isNoteName(d.name)).map(d => d.name)
    const notes = []
    let next = 0

    const worker = async () => {
      while (next < names.length) {
        const name = names[next++]
        const full = path.join(resolved, name)

        try {
          const stat = await fsImpl.promises.stat(full)

          if (stat.isFile()) notes.push({ name, path: full, size: stat.size, mtimeMs: stat.mtimeMs })
        } catch {
          // A file that vanished (or is mid-sync) is simply not listed.
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(NOTES_STAT_CONCURRENCY, names.length) }, worker))
    notes.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))

    return { notes: notes.slice(0, limit), truncated: notes.length > limit }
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

async function revealNoteForIpc(filePath, options = {}) {
  const real = await resolveNoteForIpc(filePath, options)

  options.shell.showItemInFolder(real)

  return { ok: true }
}

module.exports = { NOTE_EXTENSIONS, isNoteName, listNotesForIpc, openNoteForIpc, revealNoteForIpc }
