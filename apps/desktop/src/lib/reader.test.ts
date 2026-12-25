import { describe, expect, it } from 'vitest'

import { findInText, READER_SIZES, stepSize, withoutHeader } from './reader'

describe('the reader’s helpers', () => {
  it('steps through the sizes from any size and stays within them', () => {
    expect(stepSize(17, 1)).toBe(18)
    expect(stepSize(17.6, 1)).toBe(18)
    expect(stepSize(17.6, -1)).toBe(17)
    expect(stepSize(99, 1)).toBe(READER_SIZES.at(-1))
    expect(stepSize(1, -1)).toBe(READER_SIZES[0])
  })

  it('leaves out a YAML header, but not a text between two rules', () => {
    expect(withoutHeader('---\ntags: [a]\nlist:\n  - b\n---\n# Title')).toEqual({ body: '# Title', skipped: 5 })
    expect(withoutHeader('---\nA quote of the day.\n---\nText').skipped).toBe(0)
    expect(withoutHeader('Text\n---\n').skipped).toBe(0)
  })

  it('finds words in any case, and a formula only once', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>Лампа и <b>ЛАМПА</b></p><span class="katex-mathml">лампа</span>'
    expect(findInText(root, 'лампа').map(String)).toEqual(['Лампа', 'ЛАМПА'])
    expect(findInText(root, ' ')).toEqual([])
  })
})
