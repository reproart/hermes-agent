import { describe, expect, it } from 'vitest'

import type { HermesNoteFile } from '@/global'

import { appendNoteLink, completeLink, linkNotes, noteLinkAt, noteLinkName, openLinkAt, suggestNotes } from './note-links'

const file = (name: string, folder = ''): HermesNoteFile => ({
  folder,
  mtimeMs: 0,
  name,
  path: `/n/${folder ? `${folder}/` : ''}${name}`,
  size: 1,
  tags: []
})

const clicked = (markdown: string) => {
  const link = document.createElement('a')

  link.setAttribute('href', /\]\(([^)]*)\)/.exec(markdown)?.[1] ?? '')

  return noteLinkAt(link)
}

describe('linkNotes', () => {
  it('makes links the preview can follow back to the same name', () => {
    expect(clicked(linkNotes('см. [[План (черновик)|план]]', ['План (черновик)']))).toBe('План (черновик)')
    expect(linkNotes('[[a|b]]', ['a'])).toMatch(/^\[b\]\(#note:/)
    expect(linkNotes('[[a]]', [])).toMatch(/^\[a\]\(#no-note:/)
  })

  it('leaves code and links within the note alone', () => {
    const text = '`[[a]]` [[#part]]\n```\n[[b]]\n```'

    expect(linkNotes(text, ['a', 'b'])).toBe(text)
  })

  it('other links are not note links', () => {
    expect(clicked('[x](https://a.com)')).toBeNull()
  })
})

it('names a note by file, with the folder when the name is taken', () => {
  const notes = [file('a.md'), file('b.md'), file('b.md', 'work')]

  expect(noteLinkName(notes[0], notes)).toBe('a')
  expect(noteLinkName(notes[2], notes)).toBe('work/b')
  expect(noteLinkName({ path: 'C:\\n\\far.md' }, notes)).toBe('far')
})

it('added links gather on one line after the text', () => {
  const once = appendNoteLink('Текст.\n', 'a')

  expect(once).toBe('Текст.\n\n[[a]]\n')
  expect(appendNoteLink(once, 'b')).toBe('Текст.\n\n[[a]] [[b]]\n')
})

it('completes the link being typed', () => {
  const text = 'см. [[пл]] дальше'
  const caret = 8
  const open = openLinkAt(text, caret)!

  expect(open.query).toBe('пл')

  const edit = completeLink(text, caret, open.start, 'план')

  expect(text.slice(0, edit.start) + edit.text + text.slice(edit.end)).toBe('см. [[план]] дальше')
  expect(openLinkAt('[[план]] и', 10)).toBeNull()
  expect(openLinkAt('[[a\nb', 5)).toBeNull()
})

it('suggests by any word, names starting with the query first', () => {
  const notes = [file('мой план.md'), file('план.md'), file('x.md', 'план')]

  expect(suggestNotes(notes, 'план').map(note => note.path)[0]).toBe('/n/план.md')
  expect(suggestNotes(notes, 'план')).toHaveLength(3)
  expect(suggestNotes(notes, 'план мой')).toHaveLength(1)
  expect(suggestNotes([file('pisma-klientam.md')], 'письма клиент')).toHaveLength(1)
  // macOS keeps names decomposed.
  expect(suggestNotes([file('Май.md'.normalize('NFD'))], 'май')).toHaveLength(1)
})
