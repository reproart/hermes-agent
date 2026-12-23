'use strict'

/**
 * Who wrote what in a note: Markdown Annotations (https://github.com/iainc/Markdown-Annotations), the block at the end
 * of a file that iA Writer writes and shows. The backend signs what the model writes with the same format, see
 * plugins/note_authorship/markup.py; both are tested with tests/plugins/note_authorship/cases.json.
 *
 * Authors are keys as in the file: '&deepseek-flash' (an AI), '@Anna' (a person), '*Feed' (quoted), null for the user.
 */

const { createHash } = require('node:crypto')

const HASH_LENGTH = 32
const BLOCK =
  /(?:^|(?<=\n))---[ \t]*\r?\n[^\r\n]*?:[ \t]*(\d+(?:,\d+)?)[ \t]+SHA-256[ \t]+([0-9a-fA-F]{20,64})[ \t]*\r?\n((?:(?!\.\.\.)[^\r\n]*\r?\n)*)\.\.\.\s*$/
const AUTHOR = /^([@&*](?:\\.|[^:\\])*):([ \t\d,]*)$/
// Beyond this many pairs a passage counts as new altogether.
const MAX_PAIRS = 4_000_000
const MOVED_FROM = 20

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
// Where one code unit is one character, which is nearly always.
const SIMPLE = /^[\t\n\x20-\x7e\xa0-\xac\xae-\u02ff\u0370-\u0482\u048a-\u0590\u2010-\u2027\u2030-\u205e]*$/

/** The characters of a text as people see them; a line end is one, also when it is CR LF. */
const characters = text =>
  SIMPLE.test(text) ? text.split('') : Array.from(segmenter.segment(text), part => part.segment)

const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex')

function range(text) {
  const [start, length = '1'] = text.split(',')

  return [Number(start), Number(length)]
}

/** `{text, authors, block}`; `authors` is null when the block belongs to an earlier version of the text. */
function split(raw) {
  const match = raw.includes('SHA-256') ? BLOCK.exec(raw) : null

  if (!match) return { authors: new Array(characters(raw).length).fill(null), block: '', text: raw }

  const whole = raw.slice(0, match.index)
  const block = raw.slice(match.index)
  // The empty line before the block belongs to the block.
  const text = whole.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, '$1')
  const chars = characters(whole)
  const [at, length] = range(match[1])

  if (at + length > chars.length || !sha256(chars.slice(at, at + length).join('')).startsWith(match[2].toLowerCase())) {
    return { authors: null, block, text }
  }

  const authors = new Array(chars.length).fill(null)

  for (const line of match[3].split(/\r?\n/)) {
    const found = AUTHOR.exec(line.trim())

    for (const part of found ? found[2].split(/\s+/).filter(Boolean) : []) {
      const [start, count] = range(part)

      authors.fill(found[1].trim(), start, start + count)
    }
  }

  return { authors: authors.slice(0, characters(text).length), block, text }
}

/** The file: the text and, when anybody but the user wrote in it, the block. */
function join(text, authors) {
  const ranges = new Map()

  for (let at = 0, end; at < authors.length; at = end) {
    end = at + 1
    while (end < authors.length && authors[end] === authors[at]) end++

    if (authors[at]) {
      ranges.set(authors[at], [...(ranges.get(authors[at]) ?? []), end - at > 1 ? `${at},${end - at}` : String(at)])
    }
  }

  if (!ranges.size) return text

  const eol = text.includes('\r\n') ? '\r\n' : '\n'

  const lines = [
    `Annotations: 0,${authors.length} SHA-256 ${sha256(text).slice(0, HASH_LENGTH)}`,
    ...Array.from(ranges, ([who, where]) => `${who}: ${where.join(' ')}`)
  ]

  // Two spaces: a line break in programs that show the block as text.
  return `${text}${text.endsWith('\n') ? eol : eol + eol}---${eol}${lines.map(line => `${line}  ${eol}`).join('')}...${eol}`
}

/** `[start in a, start in b, length]` of what both lists share, in order. */
function common(a, b) {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++

  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++

  const n = a.length - head - tail
  const m = b.length - head - tail
  const out = head ? [[0, 0, head]] : []

  if (n && m && n * m <= MAX_PAIRS) {
    const width = m + 1
    const best = new Uint32Array((n + 1) * width)

    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        best[i * width + j] =
          a[head + i] === b[head + j]
            ? best[(i + 1) * width + j + 1] + 1
            : Math.max(best[(i + 1) * width + j], best[i * width + j + 1])
      }
    }

    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[head + i] === b[head + j]) {
        const last = out.at(-1)

        if (last && last[0] + last[2] === head + i && last[1] + last[2] === head + j) last[2]++
        else out.push([head + i, head + j, 1])

        i++
        j++
      } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++
      else j++
    }
  }

  if (tail) out.push([a.length - tail, b.length - tail, tail])

  return out
}

const linesOf = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
const wordsOf = text => text.match(/[\p{L}\p{N}\p{M}_]+|\s|[^\p{L}\p{N}\p{M}_\s]/gu) ?? []

function starts(parts) {
  const out = [0]

  for (const part of parts) out.push(out.at(-1) + characters(part).length)

  return out
}

/** Authors of `next`, which `who` made out of `text`: what stayed, or only moved, keeps its author. */
function rewrite(text, authors, next, who) {
  const oldLines = linesOf(text)
  const newLines = linesOf(next)
  const oldAt = starts(oldLines)
  const newAt = starts(newLines)
  const out = new Array(newAt.at(-1)).fill(who)

  const copy = (to, from, count) => {
    for (let k = 0; k < count; k++) out[to + k] = authors[from + k]
  }

  const gone = new Map()
  const fresh = []
  let i = 0
  let j = 0

  for (const [a, b, count] of [...common(oldLines, newLines), [oldLines.length, newLines.length, 0]]) {
    for (let k = i; k < a; k++) gone.set(oldLines[k].trim(), k)
    for (let k = j; k < b; k++) fresh.push(k)

    if (i < a && j < b)
      keepWords(oldLines.slice(i, a).join(''), newLines.slice(j, b).join(''), oldAt[i], newAt[j], copy)

    copy(newAt[b], oldAt[a], oldAt[a + count] - oldAt[a])
    i = a + count
    j = b + count
  }

  for (const k of fresh) {
    const line = newLines[k].trim()

    if (line.length >= MOVED_FROM && gone.has(line)) {
      const source = gone.get(line)
      const before = whole => characters(whole.slice(0, whole.indexOf(line))).length

      copy(newAt[k] + before(newLines[k]), oldAt[source] + before(oldLines[source]), characters(line).length)
    }
  }

  return out
}

function keepWords(before, after, from, to, copy) {
  const oldWords = wordsOf(before)
  const newWords = wordsOf(after)
  const oldAt = starts(oldWords)
  const newAt = starts(newWords)

  // A character of several code points that the word pattern takes apart.
  if (oldAt.at(-1) !== characters(before).length || newAt.at(-1) !== characters(after).length) return

  for (const [a, b, count] of common(oldWords, newWords)) {
    // A lone space or comma that happens to be the same is not somebody's text.
    if (newWords.slice(b, b + count).some(word => /[\p{L}\p{N}]/u.test(word))) {
      copy(to + newAt[b], from + oldAt[a], oldAt[a + count] - oldAt[a])
    }
  }
}

/** Who else than the user wrote in each line. */
function othersByLine(text, authors) {
  let at = 0

  return text.split('\n').map(line => {
    const chars = characters(line)
    const others = new Set(chars.map((char, k) => (char.trim() ? authors[at + k] : null)).filter(Boolean))

    at += chars.length + 1

    return [...others]
  })
}

/** The file after an edit. `steps` are versions of the text in order, each with who made it (null: the user). */
function edited(raw, steps) {
  const note = split(raw)

  // Changed by a program that does not know the block: the backend remembers the text and puts it right.
  if (!note.authors) {
    const last = steps.at(-1).text

    return `${last}${last.endsWith('\n') ? '\n' : '\n\n'}${note.block}`
  }

  let { authors, text } = note

  for (const step of steps) {
    authors = rewrite(text, authors, step.text, step.who)
    text = step.text
  }

  return join(text, authors)
}

/** A key the format allows, or null: names come from the renderer. */
function safeAuthor(who) {
  const kind = String(who ?? '')[0]
  const name = String(who ?? '')
    .slice(1)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

  return '&@*'.includes(kind ?? ' ') && name ? `${kind}${name.replace(/[:<>\\]/g, '\\$&')}` : null
}

module.exports = { characters, edited, join, othersByLine, rewrite, safeAuthor, split }
