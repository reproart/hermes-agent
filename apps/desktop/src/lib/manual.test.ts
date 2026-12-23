import { describe, expect, it } from 'vitest'

import manual from '../../../../docs/manual.ru.md?raw'

import { parseManual, searchManual, unknownPlaces, withLabelsOf } from './manual'

describe('the user’s manual', () => {
  it('names only places that exist in the app', () => {
    expect(unknownPlaces(manual)).toEqual([])
  })

  it('shows every place in the language of the interface', () => {
    const english = withLabelsOf(manual, 'en')
    const places = [...english.matchAll(/\*\*([^*\n]+ → [^*\n]+)\*\*/g)].map(match => match[1])
    expect(places.length).toBeGreaterThan(10)
    expect(places.filter(place => /[а-яё]/i.test(place))).toEqual([])
    expect(withLabelsOf(manual, 'ru')).toBe(manual)
  })

  it('leaves other bold text as it is written', () => {
    expect(withLabelsOf('**Настройки → Память** и **Кто решает**', 'en')).toBe('**Settings → Memory** и **Кто решает**')
    expect(unknownPlaces('**Настройки → Нет такого**')).toEqual(['Настройки → Нет такого'])
  })

  it('has best practices, and can be read by sections and searched', () => {
    const sections = parseManual(manual)
    expect(sections.some(section => section.title.includes('Лучшие практики'))).toBe(true)
    expect(sections.every(section => section.blocks.length)).toBe(true)
    // Nothing is lost on the way from the file to the page.
    const shown = sections.flatMap(section => section.blocks.map(block => block.text)).join('')
    const written = manual.slice(manual.indexOf('\n## ')).replace(/^## .*$/gm, '')
    expect(shown.replace(/\s/g, '')).toBe(written.replace(/\s/g, ''))

    const found = searchManual(sections, 'эксперт вопрос')
    expect(found.length).toBeGreaterThan(0)
    expect(found.length).toBeLessThan(sections.length)
    expect(searchManual(sections, 'абракадабра')).toEqual([])
  })
})
