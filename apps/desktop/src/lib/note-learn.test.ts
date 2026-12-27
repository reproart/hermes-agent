import { describe, expect, it } from 'vitest'

import { cleanKey, hasLearnTag, learnProblem, mergeQuestions, withLearnTag } from './note-learn'

const NOTE =
  '# Страховка квартиры\n\nПолис в «Ингосстрахе», продлевать до 15 марта.\nСтоимость в 2026 году — 8 400 ₽.\n'

const q = (question: string, key: string) => ({ key, question, style: 'implicit' as const })

describe('learnProblem', () => {
  it('accepts a key that is the note’s own words, ignoring case, ё/е, Unicode form and quotes', () => {
    expect(learnProblem(q('Когда продлевать страховку квартиры?', 'до 15 марта'), NOTE)).toBeNull()
    expect(learnProblem(q('Когда продлевать?', '«ДО 15 МАРТА»'), NOTE)).toBeNull()
    expect(learnProblem(q('Где жить?', 'елочный дом'), 'Ёлочный дом'.normalize('NFD'))).toBeNull()
  })

  it('names what is wrong, as the backend and the training pipeline would', () => {
    expect(learnProblem(q('', '8 400'), NOTE)).toBe('empty')
    expect(learnProblem(q('Какая страховая?', 'Росгосстрах'), NOTE)).toBe('notInNote')
    expect(learnProblem(q('Где полис, в Ингосстрахе?', 'Ингосстрахе'), NOTE)).toBe('inQuestion')
    expect(learnProblem(q('Что там?', 'Полис в «Ингосстрахе», продлевать до 15 марта. Стоимость в'), NOTE)).toBe(
      'tooLong'
    )
  })
})

describe('the #learn tag', () => {
  it('is found as a tag only', () => {
    expect(hasLearnTag('text #learn')).toBe(true)
    expect(hasLearnTag('(#Learn) more')).toBe(true)
    expect(hasLearnTag('#learning and a#learn')).toBe(false)
  })

  it('goes on a line of its own at the end, once', () => {
    expect(withLearnTag('# A\n\ntext\n\n')).toBe('# A\n\ntext\n\n#learn\n')
    expect(withLearnTag('')).toBe('#learn\n')
    expect(withLearnTag('text #learn\n')).toBe('text #learn\n')
  })
})

it('cleanKey drops quotes around a key, mergeQuestions adds only new wordings', () => {
  expect(cleanKey(' "8 400" ')).toBe('8 400')

  const merged = mergeQuestions(
    [q('Когда продлевать?', 'до 15 марта')],
    [q('когда продлевать?', 'x'), q('Сколько стоит?', '8 400')]
  )

  expect(merged.map(m => m.question)).toEqual(['Когда продлевать?', 'Сколько стоит?'])
})
