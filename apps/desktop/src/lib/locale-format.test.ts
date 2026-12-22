import { afterEach, describe, expect, it } from 'vitest'

import { setRuntimeI18nLocale } from '@/i18n'

import { desktopSlashDescription } from './desktop-slash-commands'
import { formatLocale, localeDateFormat } from './locale-format'

afterEach(() => setRuntimeI18nLocale('en'))

describe('interface language outside React', () => {
  it('formats dates in the language chosen after the format was created', () => {
    const month = localeDateFormat({ month: 'long' })
    const march = new Date(2026, 2, 5)

    setRuntimeI18nLocale('ru')
    expect(month().format(march)).toBe('март')

    setRuntimeI18nLocale('ja')
    expect(month().format(march)).toBe('3月')
  })

  it('leaves the regional format to the system in English', () => {
    expect(formatLocale()).toBeUndefined()
  })

  it('describes slash commands in the interface language, in English when it has no text', () => {
    const english = desktopSlashDescription('/new')

    setRuntimeI18nLocale('ja')
    expect(desktopSlashDescription('/new')).toBe(english)

    setRuntimeI18nLocale('ru')
    expect(desktopSlashDescription('/new')).toBe('Начать новый чат')
    expect(desktopSlashDescription('/my-skill', 'из навыка')).toBe('из навыка')
  })
})
