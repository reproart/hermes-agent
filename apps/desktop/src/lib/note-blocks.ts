/**
 * Splits Markdown into the top-level blocks the preview renders, each with the source line it
 * starts on. The preview wraps every block in an element carrying that line, which is what lets
 * the editor and the preview scroll to the same text instead of the same proportion (images,
 * tables and code blocks are taller or shorter in the preview than in the source).
 *
 * A block is a run of lines separated from the next by a blank line. Blank lines inside a fenced
 * code block do not split it, and a list that continues after a blank line (next block starts with a
 * list marker or is indented) stays one block so numbering and nesting survive.
 */

export interface NoteBlock {
  /** 0-based source line of the block's first line. */
  start: number
  /** Number of source lines the block spans (blank lines before the next block excluded). */
  lines: number
  text: string
}

const FENCE = /^\s{0,3}(```|~~~)/
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/

const isListStart = (text: string) => LIST_ITEM.test(text.split('\n', 1)[0] ?? '')

export function splitNoteBlocks(markdown: string): NoteBlock[] {
  const lines = markdown.split('\n')
  const raw: NoteBlock[] = []
  let current: string[] = []
  let startLine = 0
  let fence: null | string = null

  const flush = () => {
    if (current.length) {
      raw.push({ lines: current.length, start: startLine, text: current.join('\n') })
      current = []
    }
  }

  lines.forEach((line, index) => {
    const marker = FENCE.exec(line)?.[1]

    if (fence) {
      current.push(line)

      if (marker === fence) {
        fence = null
        flush() // a closing fence ends the block even when text follows without a blank line
      }

      return
    }

    if (marker) {
      // A fence opens a new block even without a blank line before it.
      flush()
      startLine = index
      fence = marker
      current.push(line)

      return
    }

    if (line.trim() === '') {
      flush()

      return
    }

    if (current.length === 0) {
      startLine = index
    }

    current.push(line)
  })

  flush()

  // Re-join a list interrupted by blank lines (loose list): the continuation starts with an
  // item marker or is indented, and the previous block is a list.
  const merged: NoteBlock[] = []

  for (const block of raw) {
    const previous = merged[merged.length - 1]

    const continues =
      previous && isListStart(previous.text) && (isListStart(block.text) || /^\s{2,}\S/.test(block.text))

    if (continues) {
      const gap = block.start - (previous.start + previous.lines)

      previous.text = `${previous.text}${'\n'.repeat(gap + 1)}${block.text}`
      previous.lines = block.start + block.lines - previous.start
    } else {
      merged.push({ ...block })
    }
  }

  return merged
}
