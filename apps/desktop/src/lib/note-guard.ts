/**
 * Checks a model's edit of a note against the original before it is shown for acceptance. The
 * instructions tell the model to keep tags, links, numbers and code as they are; this verifies it
 * did, so a silent loss becomes a visible warning above the proposal rather than a silent change.
 */

export type NoteWarningId = 'code' | 'empty' | 'length' | 'links' | 'numbers' | 'tags'

export interface NoteWarning {
  id: NoteWarningId
  /** What went missing (tags, links, numbers, code snippets); empty for `length`/`empty`. */
  missing: string[]
  /** result length / original length, for `length`. */
  ratio?: number
}

/** Allowed change in length (30% either way) and the size below which it is not checked. */
export const LENGTH_TOLERANCE = 0.3
const LENGTH_CHECK_MIN_CHARS = 200

const TAG = /(?:^|[\s([{"'«„—-])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu
const URL = /https?:\/\/[^\s)<>\]"']+/g
const MD_LINK_TARGET = /\]\(([^)\s]+)\)/g
const NUMBER = /\d+(?:[.,:/-]\d+)*/g
const LIST_MARKER = /^[ \t]*\d+[.)][ \t]+/gm
const FENCED = /^[ \t]{0,3}(```|~~~)[^\n]*\n[\s\S]*?\n[ \t]{0,3}\1[ \t]*$/gm
const INLINE_CODE = /`[^`\n]+`/g

function withoutCode(text: string) {
  return text.replace(FENCED, ' ').replace(INLINE_CODE, ' ')
}

function matches(text: string, pattern: RegExp, group = 0): string[] {
  return [...text.matchAll(new RegExp(pattern.source, pattern.flags))].map(m => m[group])
}

/** Entries of `before` that `after` has fewer of (multiset difference), in order. */
function missingFrom(before: string[], after: string[]): string[] {
  const left = new Map<string, number>()

  for (const item of after) {
    left.set(item, (left.get(item) ?? 0) + 1)
  }

  const missing: string[] = []

  for (const item of before) {
    const have = left.get(item) ?? 0

    if (have > 0) {
      left.set(item, have - 1)
    } else {
      missing.push(item)
    }
  }

  return missing
}

const unique = (items: string[]) => [...new Set(items)]

export function checkNoteEdit(original: string, result: string): NoteWarning[] {
  if (!result.trim()) {
    return [{ id: 'empty', missing: [] }]
  }

  const warnings: NoteWarning[] = []
  const plainBefore = withoutCode(original)
  const plainAfter = withoutCode(result)

  const tags = missingFrom(
    matches(plainBefore, TAG, 1).map(t => t.toLowerCase()),
    matches(plainAfter, TAG, 1).map(t => t.toLowerCase())
  )

  if (tags.length) {
    warnings.push({ id: 'tags', missing: unique(tags).map(t => `#${t}`) })
  }

  const linksOf = (text: string) => [...matches(text, URL), ...matches(text, MD_LINK_TARGET, 1)]

  const links = missingFrom(
    linksOf(original).map(l => l.replace(/[.,;:]+$/, '')),
    linksOf(result).map(l => l.replace(/[.,;:]+$/, ''))
  )

  if (links.length) {
    warnings.push({ id: 'links', missing: unique(links) })
  }

  // Numbers outside code, links and list markers ("1." of an ordered list may legitimately change).
  const numbersOf = (text: string) =>
    matches(withoutCode(text).replace(URL, ' ').replace(MD_LINK_TARGET, ' ').replace(LIST_MARKER, ''), NUMBER)

  const numbers = missingFrom(numbersOf(original), numbersOf(result))

  if (numbers.length) {
    warnings.push({ id: 'numbers', missing: unique(numbers) })
  }

  const codeOf = (text: string) =>
    [...matches(text, FENCED), ...matches(text.replace(FENCED, ' '), INLINE_CODE)].map(c => c.trim())

  const code = missingFrom(codeOf(original), codeOf(result))

  if (code.length) {
    warnings.push({ id: 'code', missing: code.map(c => (c.length > 60 ? `${c.slice(0, 57)}…` : c)) })
  }

  if (original.length >= LENGTH_CHECK_MIN_CHARS) {
    const ratio = result.length / original.length

    if (ratio < 1 - LENGTH_TOLERANCE || ratio > 1 + LENGTH_TOLERANCE) {
      warnings.push({ id: 'length', missing: [], ratio })
    }
  }

  return warnings
}
