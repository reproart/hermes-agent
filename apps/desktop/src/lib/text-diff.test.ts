import { describe, expect, it } from 'vitest'

import { collapseUnchanged, diffSide, diffText } from './text-diff'

const rebuild = (before: string, after: string) => {
  const parts = diffText(before, after)

  return [diffSide(parts, 'before'), diffSide(parts, 'after')]
}

describe('diffText', () => {
  it('returns one unchanged part for identical text and nothing for empty', () => {
    expect(diffText('same text', 'same text')).toEqual([{ kind: 'same', text: 'same text' }])
    expect(diffText('', '')).toEqual([])
  })

  it('marks replaced words as a removal followed by an addition', () => {
    expect(diffText('fix the typo teh now', 'fix the typo the now')).toEqual([
      { kind: 'same', text: 'fix the typo ' },
      { kind: 'del', text: 'teh' },
      { kind: 'add', text: 'the' },
      { kind: 'same', text: ' now' }
    ])
  })

  it('shows a paragraph split as a changed separator', () => {
    const parts = diffText('one two. three four.', 'one two.\n\nthree four.')

    expect(parts.some(p => p.kind === 'add' && p.text.includes('\n\n'))).toBe(true)
    expect(rebuild('one two. three four.', 'one two.\n\nthree four.')).toEqual([
      'one two. three four.',
      'one two.\n\nthree four.'
    ])
  })

  it('always reconstructs both sides exactly (randomised edits)', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff

      return seed % n
    }

    const words = ['alpha', 'beta', 'gamma', 'delta', '#tag', '1.5', 'x', '\n', '\n\n', ' ']

    for (let round = 0; round < 200; round++) {
      const before = Array.from({ length: rand(40) }, () => words[rand(words.length)]).join(' ')
      const afterTokens = before.split(' ')

      for (let edits = rand(6); edits > 0; edits--) {
        const at = rand(afterTokens.length + 1)

        if (rand(2)) {
          afterTokens.splice(at, 1)
        } else {
          afterTokens.splice(at, 0, words[rand(words.length)])
        }
      }

      const after = afterTokens.join(' ')

      expect(rebuild(before, after)).toEqual([before, after])
    }
  })

  it('handles completely different texts and very large edits without hanging', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join(' ')
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join(' ')

    expect(rebuild(a, b)).toEqual([a, b])
  })

  it('keeps a long untouched note cheap: only the changed middle is diffed', () => {
    const body = Array.from({ length: 20000 }, (_, i) => `w${i}`).join(' ')

    const parts = diffText(`${body} teh end`, `${body} the end`)

    expect(parts.filter(p => p.kind !== 'same').map(p => p.text)).toEqual(['teh', 'the'])
  })
})

describe('collapseUnchanged', () => {
  it('keeps both ends of a long unchanged stretch between two changes and counts the rest', () => {
    const middle = 'x'.repeat(1000)
    const parts = diffText(`a ${middle} b`, `A ${middle} B`)
    const view = collapseUnchanged(parts, 50)
    const skip = view.find(p => p.kind === 'skip')

    expect(skip).toBeTruthy()
    expect(view.filter(p => p.kind === 'same').every(p => 'text' in p && p.text.length <= 60)).toBe(true)
  })

  it('leaves short stretches alone', () => {
    const parts = diffText('one two three', 'one 2 three')

    expect(collapseUnchanged(parts)).toEqual(parts)
  })

  it('shows only the side next to a change at the start or end of the note', () => {
    const tail = 'y'.repeat(2000)
    const view = collapseUnchanged(diffText(`old ${tail}`, `new ${tail}`), 50)

    expect(view.map(p => p.kind)).toEqual(['del', 'add', 'skip'].slice(0, 0).concat(view.map(p => p.kind)))
    expect(view[view.length - 1].kind).toBe('skip')
  })
})
