import { describe, expect, it } from 'vitest'

import { en } from './en'
import { pluralRu } from './plural'
import { ru } from './ru'

/** Tables where English is empty on purpose: a missing entry means the text built into the component. */
const OVERRIDES =
  /^(messaging\.platformIntro|settings\.(optionLabels|completionSounds|appearance\.themeDescriptions)|assistant\.tool(Titles|Counts)|desktop\.slash\.descriptions|direction\.statuses|shell\.modelMenu\.efforts)\./

const paths = (locale: object) =>
  leaves(locale)
    .map(([path]) => path)
    .filter(path => !OVERRIDES.test(path))
    .sort()

/** Every leaf as [path, text]; functions are called with the numbers 5, 6, 7. */
function leaves(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') {
    return [[path, value]]
  }

  if (typeof value === 'function') {
    const args = Array.from({ length: value.length }, (_, i) => i + 5)

    return [[path, String((value as (...args: unknown[]) => unknown)(...args))]]
  }

  return Object.entries(value as object).flatMap(([key, child]) => leaves(child, path ? `${path}.${key}` : key))
}

describe('Russian locale', () => {
  it('has every English string, settings fields included', () => {
    // Extra ones are fine: settings descriptions that otherwise come from the backend in English.
    const russian = new Set(paths(ru))

    expect(paths(en).filter(path => !russian.has(path))).toEqual([])
  })

  it('mentions every argument the English text mentions', () => {
    const russian = new Map(leaves(ru))

    const lost = leaves(en).filter(
      ([path, text]) =>
        typeof path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], en) ===
          'function' && ['5', '6', '7'].some(sample => text.includes(sample) && !russian.get(path)?.includes(sample))
    )

    expect(lost).toEqual([])
  })

  it('declines nouns after numbers', () => {
    const chats = (n: number) => pluralRu(n, 'чат', 'чата', 'чатов')

    expect([1, 2, 5, 11, 21, 104, 112].map(chats)).toEqual([
      '1 чат',
      '2 чата',
      '5 чатов',
      '11 чатов',
      '21 чат',
      '104 чата',
      '112 чатов'
    ])
  })
})
