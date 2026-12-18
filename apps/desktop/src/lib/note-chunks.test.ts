import { describe, expect, it } from 'vitest'

import { chunkNote } from './note-chunks'

const rebuilt = (text: string, max: number) =>
  chunkNote(text, max)
    .map(c => c.text)
    .join('')

describe('chunkNote', () => {
  it('keeps a short note as one chunk', () => {
    expect(chunkNote('# T\n\nshort')).toEqual([{ end: 10, start: 0, text: '# T\n\nshort' }])
    expect(chunkNote('')).toEqual([])
  })

  it('always rebuilds the original exactly, whatever the cut points', () => {
    const paragraph = 'Sentence one is here. Sentence two follows it. '.repeat(30)
    const text = `# A\n\n${paragraph}\n\n## B\n${paragraph}\nline\n\n\n${'word '.repeat(900)}\n- x\n- y\n`

    for (const max of [200, 500, 1500, 6000]) {
      expect(rebuilt(text, max)).toBe(text)
    }
  })

  it('cuts before headings and between paragraphs rather than mid-paragraph when it can', () => {
    const text = `# One\n${'a '.repeat(100)}\n\n# Two\n${'b '.repeat(100)}\n\n# Three\n${'c '.repeat(100)}`
    const chunks = chunkNote(text, 450)

    expect(chunks.length).toBe(2)
    expect(chunks[1].text.startsWith('# Three')).toBe(true)
    expect(chunks.every(c => c.text.length <= 450)).toBe(true)
  })

  it('never splits a fenced code block, even one with blank lines', () => {
    const code = '```py\nline1\n\nline2\n\n# not a heading\nline3\n```'
    const text = `intro\n\n${code}\n\n${'tail '.repeat(100)}`

    for (const max of [30, 60, 100]) {
      const chunks = chunkNote(text, max)

      expect(chunks.map(c => c.text).join('')).toBe(text)
      expect(chunks.filter(c => c.text.includes('line1')).every(c => c.text.includes('line3'))).toBe(true)
    }
  })

  it('splits one enormous line at sentence ends', () => {
    const text = 'Word word word. '.repeat(100)
    const chunks = chunkNote(text, 300)

    expect(chunks.length).toBeGreaterThan(4)
    expect(chunks.map(c => c.text).join('')).toBe(text)
    expect(chunks.slice(0, -1).every(c => c.text.endsWith('. '))).toBe(true)
  })

  it('reports offsets into the original', () => {
    const text = `${'a '.repeat(200)}\n\n${'b '.repeat(200)}`

    for (const chunk of chunkNote(text, 500)) {
      expect(text.slice(chunk.start, chunk.end)).toBe(chunk.text)
    }
  })
})
