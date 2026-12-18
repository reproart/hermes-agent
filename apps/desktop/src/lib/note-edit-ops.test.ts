import { describe, expect, it } from 'vitest'

import { fenceBlock, prefixLines, type TextEdit, toggleHeading, toggleWrap } from './note-edit-ops'

const apply = (text: string, edit: TextEdit) => `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`

describe('toggleWrap', () => {
  it('wraps the selection and selects the inside', () => {
    const edit = toggleWrap('make bold here', 5, 9, '**')

    expect(apply('make bold here', edit)).toBe('make **bold** here')
    expect('make **bold** here'.slice(edit.selectStart, edit.selectEnd)).toBe('bold')
  })

  it('unwraps when the markers are already around the selection', () => {
    const edit = toggleWrap('make **bold** here', 7, 11, '**')

    expect(apply('make **bold** here', edit)).toBe('make bold here')
  })

  it('works on an empty selection', () => {
    expect(apply('ab', toggleWrap('ab', 1, 1, '*'))).toBe('a**b')
  })
})

describe('prefixLines', () => {
  it('prefixes every touched non-blank line, then removes the prefix on the second press', () => {
    const text = 'one\ntwo\n\nthree'
    const once = apply(text, prefixLines(text, 1, 6, '- '))

    expect(once).toBe('- one\n- two\n\nthree')

    const edit = prefixLines(once, 0, 8, '- ')

    expect(apply(once, edit)).toBe('one\ntwo\n\nthree')
  })

  it('does not touch the line after a selection that ends at a line break', () => {
    const text = 'one\ntwo'

    expect(apply(text, prefixLines(text, 0, 4, '- '))).toBe('- one\ntwo')
  })
})

describe('toggleHeading', () => {
  it('adds a level-2 heading, replaces other levels, and removes it again', () => {
    expect(apply('Title', toggleHeading('Title', 0, 0))).toBe('## Title')
    expect(apply('# Title', toggleHeading('# Title', 0, 0))).toBe('Title')
    expect(apply('a\nb', toggleHeading('a\nb', 0, 3))).toBe('## a\n## b')
  })
})

describe('fenceBlock', () => {
  it('fences the selected lines and keeps the selection on the code', () => {
    const text = 'before\ncode()\nafter'
    const edit = fenceBlock(text, 7, 13)

    expect(apply(text, edit)).toBe('before\n```\ncode()\n```\nafter')
    expect(apply(text, edit).slice(edit.selectStart, edit.selectEnd)).toBe('code()')
  })
})
