import type { HermesNoteFile } from '@/global'
import type { TextEdit } from '@/lib/note-edit-ops'
import { transliterate } from '@/lib/note-slug'

/** `[[links]]` between notes, as text. Which note a name means is decided by the backend (plugins/semantic_search/links.py). */

const PREFIX = '#note:'
const MISSING = '#no-note:'
const FENCE = /^\s*(```|~~~)/
/** Inline code (kept as is) or a link. */
const CODE_OR_LINK = /`[^`\n]*`|(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g

const escapeLabel = (label: string) => label.replace(/([\\`*_[\]<>~])/g, '\\$1')

/** The text with every `[[name]]` as a Markdown link the preview can follow; `known` are the names that lead to a note. */
export function linkNotes(text: string, known: readonly string[]): string {
  let fence: null | string = null

  return text
    .split('\n')
    .map(line => {
      const marker = FENCE.exec(line)?.[1]

      if (marker) {
        fence = fence === null ? marker : fence === marker ? null : fence

        return line
      }

      return fence !== null
        ? line
        : line.replace(CODE_OR_LINK, (whole, _embed, name?: string, label?: string) => {
            const target = name?.trim()

            if (!target || target.startsWith('#')) {
              return whole
            }

            const href = (known.includes(target) ? PREFIX : MISSING) + encodeURIComponent(target)

            return `[${escapeLabel(label?.trim() || target)}](${href.replace(/[()]/g, c => (c === '(' ? '%28' : '%29'))})`
          })
    })
    .join('\n')
}

/** The name in the note link that was clicked: null when it was not one. */
export function noteLinkAt(target: EventTarget): null | string {
  const href = target instanceof Element ? (target.closest('a')?.getAttribute('href') ?? '') : ''
  const prefix = [PREFIX, MISSING].find(start => href.startsWith(start))

  return prefix ? decodeURIComponent(href.slice(prefix.length)) : null
}

const stem = (file: Pick<HermesNoteFile, 'name'>) => file.name.replace(/\.[^.]+$/, '')

/** How to name a note in a link: its file name, with the folder when another note has the same one. */
export function noteLinkName(note: { path: string }, notes: readonly HermesNoteFile[]): string {
  const file = notes.find(candidate => candidate.path === note.path)

  if (!file) {
    return stem({ name: note.path.split(/[\\/]/).pop() ?? note.path })
  }

  const taken = notes.some(other => other !== file && stem(other).toLowerCase() === stem(file).toLowerCase())

  return taken && file.folder ? `${file.folder}/${stem(file)}` : stem(file)
}

/** The text with a link added at the end; links added one after another share a line. */
export function appendNoteLink(text: string, name: string): string {
  const body = text.trimEnd()
  const last = body.slice(body.lastIndexOf('\n') + 1)
  const separator = !body ? '' : /^(\[\[[^[\]\n]+\]\]\s*)+$/.test(last) ? ' ' : '\n\n'

  return `${body}${separator}[[${name}]]\n`
}

/** The unfinished `[[name` the caret is in, if any. */
export function openLinkAt(text: string, caret: number): null | { query: string; start: number } {
  const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret)
  const match = /\[\[([^[\]|]*)$/.exec(line)

  return match ? { query: match[1], start: caret - match[1].length } : null
}

/**
 * Notes whose name or folder contains every word of the query; names starting with it first.
 * Notes saved by the app have transliterated names, so `письм` also finds `pisma`.
 */
export function suggestNotes(notes: readonly HermesNoteFile[], query: string, limit = 6): HermesNoteFile[] {
  const wanted = query.normalize('NFC').toLowerCase().trim()
  const words = wanted.split(/\s+/)
  const starts = (name: string) => name.includes(`/${wanted}`) || name.includes(`/${transliterate(wanted)}`)

  return notes
    .map(file => ({ file, name: `${file.folder}/${stem(file)}`.normalize('NFC').toLowerCase() }))
    .filter(({ name }) => words.every(word => name.includes(word) || name.includes(transliterate(word))))
    .sort((a, b) => Number(starts(b.name)) - Number(starts(a.name)))
    .slice(0, limit)
    .map(({ file }) => file)
}

/** Finish the link the caret is in with `name` and put the caret after it. */
export function completeLink(text: string, caret: number, start: number, name: string): TextEdit {
  const end = text.startsWith(']]', caret) ? caret + 2 : caret
  const inserted = `${name}]]`

  return { end, selectEnd: start + inserted.length, selectStart: start + inserted.length, start, text: inserted }
}
