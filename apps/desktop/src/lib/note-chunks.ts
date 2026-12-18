/**
 * Cuts a long note into pieces for the model, so that no answer is cut off by the output limit.
 * The pieces are contiguous ranges of the original: `chunks.map(c => c.text).join('') === text`,
 * so replacing each piece with its processed version rebuilds the note without touching the
 * separators between them.
 *
 * Cuts fall, in order of preference, before headings, between paragraphs, at line breaks, and
 * (only for a single enormous line) at sentence or word ends. A fenced code block is never cut.
 */

export interface NoteChunk {
  end: number
  start: number
  text: string
}

export const DEFAULT_CHUNK_CHARS = 6000

const FENCE = /^\s{0,3}(```|~~~)/
const HEADING = /^#{1,6}\s/

/** Offsets where a new unit may start (heading lines and paragraph starts outside code fences). */
function unitBoundaries(text: string): number[] {
  const boundaries = [0]
  let offset = 0
  let fence: null | string = null
  let afterBlank = false

  for (const line of text.split('\n')) {
    const marker = FENCE.exec(line)?.[1]
    const isBlank = line.trim() === ''

    if (fence) {
      if (marker === fence) {
        fence = null
      }
    } else if (marker) {
      if (offset > 0) {
        boundaries.push(offset)
      }

      fence = marker
    } else if (!isBlank && offset > 0 && (afterBlank || HEADING.test(line))) {
      boundaries.push(offset)
    }

    if (!fence || marker) {
      afterBlank = isBlank
    }

    offset += line.length + 1
  }

  return [...new Set(boundaries)].filter(b => b < text.length).sort((a, b) => a - b)
}

/** Split an oversized range at line breaks, then sentence/word ends, then hard. */
function splitLong(text: string, start: number, end: number, max: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let from = start

  while (end - from > max) {
    const window = text.slice(from, from + max)
    let cut = window.lastIndexOf('\n') + 1

    if (cut < max * 0.3) {
      const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '))
      cut = sentence > max * 0.3 ? sentence + 2 : window.lastIndexOf(' ') + 1
    }

    if (cut <= 0) {
      cut = max
    }

    out.push([from, from + cut])
    from += cut
  }

  out.push([from, end])

  return out
}

export function chunkNote(text: string, maxChars = DEFAULT_CHUNK_CHARS): NoteChunk[] {
  if (!text) {
    return []
  }

  const boundaries = unitBoundaries(text)
  const units: Array<[number, number]> = []

  boundaries.forEach((from, index) => {
    const to = index + 1 < boundaries.length ? boundaries[index + 1] : text.length
    const inFence = FENCE.test(text.slice(from, text.indexOf('\n', from) === -1 ? undefined : text.indexOf('\n', from)))

    // A fenced block is kept whole even when it is large (the model must not see half of it).
    units.push(
      ...(to - from > maxChars && !inFence ? splitLong(text, from, to, maxChars) : [[from, to] as [number, number]])
    )
  })

  const chunks: NoteChunk[] = []
  let start = units[0][0]
  let end = units[0][1]

  for (const [from, to] of units.slice(1)) {
    if (to - start > maxChars) {
      chunks.push({ end, start, text: text.slice(start, end) })
      start = from
    }

    end = to
  }

  chunks.push({ end, start, text: text.slice(start, end) })

  return chunks
}
