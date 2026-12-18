import { describe, expect, it } from 'vitest'

import { checkNoteEdit } from './note-guard'

const ids = (original: string, result: string) => checkNoteEdit(original, result).map(w => w.id)

describe('checkNoteEdit', () => {
  it('accepts a faithful edit', () => {
    const original =
      'claw esp32 #ai #embs\nsee https://example.com/a and [doc](https://x.test/d), 12 items on 2026-01-05\n`code`'

    const result =
      'Claw ESP32 #ai #embs\n\nSee https://example.com/a and [doc](https://x.test/d), 12 items on 2026-01-05.\n\n`code`'

    expect(checkNoteEdit(original, result)).toEqual([])
  })

  it('reports a lost tag, link, number and code snippet', () => {
    const original = 'topic #ai #embs https://example.com/a version 3.14 and 42 `rm -rf` \n```py\nprint(1)\n```'
    const result = 'topic #ai version 3.14 text'

    const warnings = checkNoteEdit(original, result)

    expect(warnings.map(w => w.id).sort()).toEqual(['code', 'links', 'numbers', 'tags'])
    expect(warnings.find(w => w.id === 'tags')?.missing).toEqual(['#embs'])
    expect(warnings.find(w => w.id === 'numbers')?.missing).toEqual(['42'])
    expect(warnings.find(w => w.id === 'links')?.missing).toEqual(['https://example.com/a'])
  })

  it('compares tags case-insensitively and ignores # inside code and headings', () => {
    expect(ids('# Heading\n#AI text `#notatag`', '# Heading\n\n#ai text `#notatag`')).toEqual([])
  })

  it('counts repeats: dropping one of two equal numbers is a loss', () => {
    expect(ids('5 apples and 5 pears', '5 apples and pears')).toEqual(['numbers'])
  })

  it('does not flag ordered list numbering changes', () => {
    expect(ids('1. one\n2. two\n3. three', '- one\n- two\n- three')).toEqual([])
  })

  it('flags a changed fenced block even if only a character differs', () => {
    expect(ids('```js\nlet a = 1\n```', '```js\nlet a = 2\n```')).toContain('code')
  })

  it('checks length only for notes of some size, with a 30% tolerance', () => {
    const long = 'word '.repeat(100)

    expect(ids(long, long.slice(0, 200))).toEqual(['length'])
    expect(ids(long, `${long}${long}`)).toEqual(['length'])
    expect(ids(long, long.slice(0, 400))).toEqual([])
    expect(ids('short note here', 'x')).toEqual([])
  })

  it('treats an empty answer as its own warning', () => {
    expect(ids('some text', '  ')).toEqual(['empty'])
  })
})
