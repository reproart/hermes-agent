import { describe, expect, it } from 'vitest'

import {
  editorScrollForLine,
  lineAtEditorScroll,
  lineAtPreviewScroll,
  type PreviewBox,
  previewScrollForLine
} from './scroll-sync'

// Four source lines: 0 and 1 one row (20px), line 2 wraps to three rows (60px), line 3 one row.
const offsets = [0, 20, 40, 100]
const total = 120

// Preview: a heading (line 0), a tall image-like paragraph (lines 1-2, 300px) and a last block.
const boxes: PreviewBox[] = [
  { height: 40, lines: 1, start: 0, top: 0 },
  { height: 300, lines: 2, start: 1, top: 50 },
  { height: 30, lines: 1, start: 4, top: 380 }
]

describe('editor mapping', () => {
  it('turns a scroll position into a fractional line, accounting for wrapped lines', () => {
    expect(lineAtEditorScroll(offsets, total, 0)).toBe(0)
    expect(lineAtEditorScroll(offsets, total, 30)).toBeCloseTo(1.5)
    expect(lineAtEditorScroll(offsets, total, 70)).toBeCloseTo(2.5) // halfway down the 60px wrapped line
    expect(lineAtEditorScroll(offsets, total, 9999)).toBeCloseTo(4)
    expect(lineAtEditorScroll([], 0, 50)).toBe(0)
  })

  it('is the inverse of editorScrollForLine', () => {
    for (const line of [0, 0.5, 1.25, 2.75, 3.5]) {
      expect(lineAtEditorScroll(offsets, total, editorScrollForLine(offsets, total, line))).toBeCloseTo(line)
    }
  })
})

describe('preview mapping', () => {
  it('maps a source line to the block that contains it, proportionally inside the block', () => {
    expect(previewScrollForLine(boxes, 0)).toBe(0)
    expect(previewScrollForLine(boxes, 1)).toBe(50)
    expect(previewScrollForLine(boxes, 2)).toBe(200) // half of the 2-line, 300px block
    expect(previewScrollForLine(boxes, 4)).toBe(380)
  })

  it('glides across the gap between blocks and clamps at the ends', () => {
    // block 1 ends at source line 3 / px 350; block 2 starts at line 4 / px 380
    expect(previewScrollForLine(boxes, 3)).toBe(350)
    expect(previewScrollForLine(boxes, 3.5)).toBe(365)
    expect(previewScrollForLine(boxes, 99)).toBe(410)
    expect(previewScrollForLine([], 5)).toBe(0)
  })

  it('is the inverse of lineAtPreviewScroll', () => {
    for (const line of [0, 1, 1.5, 2, 3.5, 4, 4.5]) {
      expect(lineAtPreviewScroll(boxes, previewScrollForLine(boxes, line))).toBeCloseTo(line)
    }
  })

  it('a tall block scrolls smoothly: equal pixel steps are equal line steps inside it', () => {
    const a = lineAtPreviewScroll(boxes, 100)
    const b = lineAtPreviewScroll(boxes, 200)
    const c = lineAtPreviewScroll(boxes, 300)

    expect(b - a).toBeCloseTo(c - b)
  })
})

describe('both directions agree', () => {
  it('editor scroll -> line -> preview scroll -> line -> editor scroll returns to the start', () => {
    for (const y of [0, 15, 30, 70, 100]) {
      const line = lineAtEditorScroll(offsets, total, y)
      const back = lineAtPreviewScroll(boxes, previewScrollForLine(boxes, line))

      expect(editorScrollForLine(offsets, total, back)).toBeCloseTo(y)
    }
  })
})
