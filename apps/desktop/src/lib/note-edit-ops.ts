/**
 * Pure text edits for the note editor's toolbar. Each returns the range of the original to
 * replace, the replacement, and where the selection should be afterwards; the editor applies it
 * through the browser's own insert command so the native undo stack (Ctrl/⌘Z) keeps working.
 */

export interface TextEdit {
  /** End (exclusive) of the replaced range in the original text. */
  end: number
  selectEnd: number
  selectStart: number
  /** Start of the replaced range in the original text. */
  start: number
  text: string
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1

const lineEnd = (text: string, at: number) => {
  const index = text.indexOf('\n', at)

  return index === -1 ? text.length : index
}

/** Wrap the selection in a marker (`**`, `*`), or unwrap it when already wrapped. */
export function toggleWrap(text: string, from: number, to: number, marker: string): TextEdit {
  const inner = text.slice(from, to)
  const before = text.slice(Math.max(0, from - marker.length), from)
  const after = text.slice(to, to + marker.length)

  if (before === marker && after === marker) {
    return {
      end: to + marker.length,
      selectEnd: from - marker.length + inner.length,
      selectStart: from - marker.length,
      start: from - marker.length,
      text: inner
    }
  }

  return {
    end: to,
    selectEnd: from + marker.length + inner.length,
    selectStart: from + marker.length,
    start: from,
    text: `${marker}${inner}${marker}`
  }
}

/** Put `prefix` at the start of every line the selection touches, or remove it if all have it. */
export function prefixLines(text: string, from: number, to: number, prefix: string): TextEdit {
  const start = lineStart(text, from)
  // A selection that ends right after a line break does not include the next line.
  const end = lineEnd(text, to > from && text[to - 1] === '\n' ? to - 1 : to)
  const lines = text.slice(start, end).split('\n')
  const all = lines.every(line => line.startsWith(prefix) || line.trim() === '')

  const next = lines
    .map(line => (line.trim() === '' ? line : all ? line.slice(prefix.length) : `${prefix}${line}`))
    .join('\n')

  return { end, selectEnd: start + next.length, selectStart: start, start, text: next }
}

/** Turn headings of any depth on the touched lines into `## ` (or remove the heading). */
export function toggleHeading(text: string, from: number, to: number): TextEdit {
  const start = lineStart(text, from)
  const end = lineEnd(text, to)
  const lines = text.slice(start, end).split('\n')
  const all = lines.every(line => /^#{1,6}\s/.test(line) || line.trim() === '')

  const next = lines
    .map(line =>
      line.trim() === '' ? line : all ? line.replace(/^#{1,6}\s+/, '') : `## ${line.replace(/^#{1,6}\s+/, '')}`
    )
    .join('\n')

  return { end, selectEnd: start + next.length, selectStart: start, start, text: next }
}

/** Fence the selected lines as a code block (or insert an empty one). */
export function fenceBlock(text: string, from: number, to: number): TextEdit {
  const start = lineStart(text, from)
  const end = lineEnd(text, to)
  const body = text.slice(start, end)
  const next = `\`\`\`\n${body}\n\`\`\``

  return { end, selectEnd: start + 4 + body.length, selectStart: start + 4, start, text: next }
}
