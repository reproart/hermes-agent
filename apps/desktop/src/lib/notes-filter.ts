import type { HermesNoteFile } from '@/global'

/**
 * Filtering of the notes list. The search box is split into words: a word that
 * starts with `#` filters by tag (prefix match, so `#em` finds `#embs`), every
 * other word must appear in the note's folder/name. Chip-selected tags are
 * added on top and ALL of them must be present.
 */

export interface NotesQuery {
  tags: string[]
  words: string[]
}

export function parseNotesQuery(input: string): NotesQuery {
  const query: NotesQuery = { tags: [], words: [] }

  for (const token of input.trim().toLowerCase().split(/\s+/)) {
    if (!token) {
      continue
    }

    if (token.startsWith('#')) {
      if (token.length > 1) {
        query.tags.push(token.slice(1))
      }
    } else {
      query.words.push(token)
    }
  }

  return query
}

export function filterNotes(
  notes: HermesNoteFile[],
  input: string,
  chipTags: readonly string[] = []
): HermesNoteFile[] {
  const { tags, words } = parseNotesQuery(input)

  if (!tags.length && !words.length && !chipTags.length) {
    return notes
  }

  return notes.filter(file => {
    const haystack = `${file.folder}/${file.name}`.toLowerCase()
    const own = file.tags ?? []

    return (
      words.every(word => haystack.includes(word)) &&
      tags.every(tag => own.some(candidate => candidate.startsWith(tag))) &&
      chipTags.every(tag => own.includes(tag))
    )
  })
}

/** Tags of the given notes with how many notes carry each, most used first. */
export function tagCounts(notes: HermesNoteFile[]): Array<{ count: number; tag: string }> {
  const counts = new Map<string, number>()

  for (const file of notes) {
    for (const tag of file.tags ?? []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }

  return [...counts]
    .map(([tag, count]) => ({ count, tag }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}
