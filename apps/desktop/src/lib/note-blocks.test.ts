import { describe, expect, it } from 'vitest'

import { splitNoteBlocks } from './note-blocks'

describe('splitNoteBlocks', () => {
  it('splits on blank lines and records the starting source line', () => {
    const blocks = splitNoteBlocks('# Title\n\nFirst paragraph\nstill first\n\n\nSecond')

    expect(blocks.map(b => [b.start, b.lines, b.text])).toEqual([
      [0, 1, '# Title'],
      [2, 2, 'First paragraph\nstill first'],
      [6, 1, 'Second']
    ])
  })

  it('keeps a fenced code block whole, blank lines included', () => {
    const blocks = splitNoteBlocks('before\n```js\na\n\nb\n```\nafter')

    expect(blocks.map(b => b.text)).toEqual(['before', '```js\na\n\nb\n```', 'after'])
    expect(blocks[1]).toMatchObject({ lines: 5, start: 1 })
  })

  it('does not treat a fence marker inside a longer fence as closing it', () => {
    const blocks = splitNoteBlocks('~~~\n```\n~~~\n\nnext')

    expect(blocks.map(b => b.text)).toEqual(['~~~\n```\n~~~', 'next'])
  })

  it('keeps a list together when blank lines separate its items', () => {
    const blocks = splitNoteBlocks('1. one\n\n2. two\n\n   nested text\n\nplain')

    expect(blocks.map(b => b.text)).toEqual(['1. one\n\n2. two\n\n   nested text', 'plain'])
    expect(blocks[0]).toMatchObject({ lines: 5, start: 0 })
    expect(blocks[1].start).toBe(6)
  })

  it('returns no blocks for blank input', () => {
    expect(splitNoteBlocks('')).toEqual([])
    expect(splitNoteBlocks('\n\n  \n')).toEqual([])
  })
})
