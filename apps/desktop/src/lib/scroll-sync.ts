/**
 * Scroll synchronisation between the note editor and its preview, by source line rather than by
 * proportion. Pure math: the DOM measuring lives next to the editor.
 *
 * - The editor reports `offsets[i]`: the pixel offset of source line `i` inside the textarea's
 *   content (wrapped lines make a line taller than one row), plus the content's total height.
 * - The preview reports one box per rendered top-level block: the source line it starts on, how
 *   many source lines it spans, and where it sits in the preview.
 *
 * Positions are fractional lines (12.5 = halfway through line 12), so scrolling inside one tall
 * block moves smoothly.
 */

export interface PreviewBox {
  /** Pixel height of the block in the preview. */
  height: number
  /** Number of source lines the block spans. */
  lines: number
  /** 0-based source line the block starts on. */
  start: number
  /** Pixel offset of the block's top in the preview content. */
  top: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The (fractional) source line at the top of an editor scrolled to `scrollTop`. */
export function lineAtEditorScroll(offsets: readonly number[], totalHeight: number, scrollTop: number): number {
  if (offsets.length === 0) {
    return 0
  }

  const y = Math.max(0, scrollTop)
  let low = 0
  let high = offsets.length - 1

  while (low < high) {
    const mid = (low + high + 1) >> 1

    if (offsets[mid] <= y) {
      low = mid
    } else {
      high = mid - 1
    }
  }

  const end = low + 1 < offsets.length ? offsets[low + 1] : totalHeight
  const span = Math.max(1, end - offsets[low])

  return low + clamp((y - offsets[low]) / span, 0, 1)
}

/** The editor scroll position that puts (fractional) source line `line` at the top. */
export function editorScrollForLine(offsets: readonly number[], totalHeight: number, line: number): number {
  if (offsets.length === 0) {
    return 0
  }

  const index = clamp(Math.floor(line), 0, offsets.length - 1)
  const end = index + 1 < offsets.length ? offsets[index + 1] : totalHeight

  return offsets[index] + clamp(line - index, 0, 1) * (end - offsets[index])
}

/** The preview scroll position for (fractional) source line `line`. */
export function previewScrollForLine(boxes: readonly PreviewBox[], line: number): number {
  if (boxes.length === 0) {
    return 0
  }

  if (line <= boxes[0].start) {
    return 0
  }

  let index = 0

  for (let i = 0; i < boxes.length; i++) {
    if (boxes[i].start <= line) {
      index = i
    } else {
      break
    }
  }

  const box = boxes[index]
  const end = box.start + Math.max(1, box.lines)

  if (line <= end) {
    return box.top + ((line - box.start) / Math.max(1, box.lines)) * box.height
  }

  // Between two blocks (blank lines): glide from the end of this one to the top of the next.
  const next = boxes[index + 1]

  if (!next) {
    return box.top + box.height
  }

  const t = (line - end) / Math.max(1, next.start - end)

  return box.top + box.height + clamp(t, 0, 1) * (next.top - (box.top + box.height))
}

/** The (fractional) source line at the top of a preview scrolled to `scrollTop`. */
export function lineAtPreviewScroll(boxes: readonly PreviewBox[], scrollTop: number): number {
  if (boxes.length === 0) {
    return 0
  }

  const y = Math.max(0, scrollTop)

  if (y <= boxes[0].top) {
    return 0
  }

  let index = 0

  for (let i = 0; i < boxes.length; i++) {
    if (boxes[i].top <= y) {
      index = i
    } else {
      break
    }
  }

  const box = boxes[index]
  const lines = Math.max(1, box.lines)

  if (y <= box.top + box.height) {
    return box.start + clamp((y - box.top) / Math.max(1, box.height), 0, 1) * lines
  }

  const next = boxes[index + 1]

  if (!next) {
    return box.start + lines
  }

  const gap = next.top - (box.top + box.height)
  const t = gap > 0 ? (y - (box.top + box.height)) / gap : 1

  return box.start + lines + clamp(t, 0, 1) * (next.start - (box.start + lines))
}
