import type { HermesLearnQuestion } from '@/global'

/** The tag that marks a note to learn from (training a notes adapter on the user's own notes). */
export const LEARN_TAG = 'learn'

const KEY_WORDS = 8
const KEY_CHARS = 80
const TAG = new RegExp(`(?:^|[\\s([{"'«„—-])#${LEARN_TAG}(?![\\p{L}\\p{N}_\\-/])`, 'iu')

export type LearnProblem = 'empty' | 'inQuestion' | 'notInNote' | 'tooLong'

const fold = (text: string) => text.normalize('NFC').toLowerCase().replace(/ё/g, 'е')

/** Quotes around a key are not part of it. */
export const cleanKey = (key: string) => key.trim().replace(/^[«»"'`]+|[«»"'`]+$/g, '')

/**
 * Why a question cannot be used for training, or null. The same rules as the backend (hermes_cli/note_learn.py) and
 * the training pipeline: the key is the note's own words, short, and not given away by the question.
 */
export function learnProblem(question: HermesLearnQuestion, text: string): LearnProblem | null {
  const q = question.question.trim()
  const key = cleanKey(question.key)

  if (!q || !key) {
    return 'empty'
  }

  if (key.length > KEY_CHARS || key.split(/\s+/).length > KEY_WORDS) {
    return 'tooLong'
  }

  if (!fold(text).includes(fold(key))) {
    return 'notInNote'
  }

  if (fold(q).includes(fold(key))) {
    return 'inQuestion'
  }

  return null
}

export const hasLearnTag = (text: string) => TAG.test(text)

/** The text with #learn on a line of its own at the end (unchanged when it has the tag). */
export function withLearnTag(text: string): string {
  if (hasLearnTag(text)) {
    return text
  }

  const body = text.replace(/\s+$/, '')

  return `${body}${body ? '\n\n' : ''}#${LEARN_TAG}\n`
}

/** Questions not yet in the list (by their wording), appended after it. */
export function mergeQuestions(list: HermesLearnQuestion[], more: HermesLearnQuestion[]): HermesLearnQuestion[] {
  const seen = new Set(list.map(q => fold(q.question.trim())))
  const out = [...list]

  for (const q of more) {
    const k = fold(q.question.trim())

    if (k && !seen.has(k)) {
      seen.add(k)
      out.push(q)
    }
  }

  return out
}
