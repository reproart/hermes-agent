import { describe, expect, it } from 'vitest'

import type { HermesNoteFile } from '@/global'

import { filterNotes, parseNotesQuery, tagCounts } from './notes-filter'

const note = (name: string, tags: string[], folder = ''): HermesNoteFile => ({
  folder,
  mtimeMs: 0,
  name,
  path: `/n/${folder}/${name}`,
  size: 1,
  tags
})

const notes = [
  note('claw.txt', ['ai', 'embs', 'esp32']),
  note('plan.md', ['ai'], 'Projects'),
  note('recipes.md', ['food']),
  note('old.md', [])
]

describe('parseNotesQuery', () => {
  it('splits #tags from words and ignores a lone #', () => {
    expect(parseNotesQuery('  Plan #AI # ')).toEqual({ tags: ['ai'], without: [], words: ['plan'] })
  })
})

describe('filterNotes', () => {
  it('leaves out notes with a -#tag', () => {
    expect(filterNotes(notes, '-#ai').map(file => file.name)).toEqual(['recipes.md', 'old.md'])
    expect(filterNotes(notes, '#ai -#embs -#').map(file => file.name)).toEqual(['plan.md'])
  })

  it('returns everything for an empty query', () => {
    expect(filterNotes(notes, '  ')).toBe(notes)
  })

  it('matches words against folder and name', () => {
    expect(filterNotes(notes, 'projects').map(n => n.name)).toEqual(['plan.md'])
  })

  it('matches #tags by prefix and combines with words', () => {
    expect(filterNotes(notes, '#em').map(n => n.name)).toEqual(['claw.txt'])
    expect(filterNotes(notes, '#ai plan').map(n => n.name)).toEqual(['plan.md'])
  })

  it('requires every chip tag (AND)', () => {
    expect(filterNotes(notes, '', ['ai']).map(n => n.name)).toEqual(['claw.txt', 'plan.md'])
    expect(filterNotes(notes, '', ['ai', 'esp32']).map(n => n.name)).toEqual(['claw.txt'])
    expect(filterNotes(notes, '', ['ai', 'food'])).toEqual([])
  })

  it('tolerates notes without tags (older list payloads)', () => {
    const legacy = { ...note('x.md', []), tags: undefined } as unknown as HermesNoteFile

    expect(filterNotes([legacy], '#ai')).toEqual([])
    expect(filterNotes([legacy], 'x')).toEqual([legacy])
  })
})

describe('tagCounts', () => {
  it('counts notes per tag, sorted alphabetically', () => {
    expect(tagCounts(notes)).toEqual([
      { count: 2, tag: 'ai' },
      { count: 1, tag: 'embs' },
      { count: 1, tag: 'esp32' },
      { count: 1, tag: 'food' }
    ])
  })

  it('orders by name even when a later tag is more common', () => {
    const list = [note('a.md', ['zebra']), note('b.md', ['zebra']), note('c.md', ['apple'])]

    expect(tagCounts(list).map(entry => entry.tag)).toEqual(['apple', 'zebra'])
  })
})
