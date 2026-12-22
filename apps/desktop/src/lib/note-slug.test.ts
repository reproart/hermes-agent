import { describe, expect, it } from 'vitest'

import { fallbackStem, MAX_STEM_LENGTH, noteFileStem, titleSource, transliterate } from './note-slug'

const NOW = new Date(2026, 11, 22, 15, 30)

describe('transliterate', () => {
  it('turns Russian, Ukrainian and accented Latin into plain ASCII', () => {
    expect(transliterate('Щука, ёж и Юла: съезд')).toBe('shchuka, ezh i yula: sezd')
    expect(transliterate('Їжак і ґанок')).toBe('yizhak i ganok')
    expect(transliterate('Café Müller')).toBe('cafe muller')
  })
})

describe('titleSource', () => {
  it('prefers the first heading over earlier text', () => {
    expect(titleSource('Intro line\n\n## The real title\nbody')).toBe('The real title')
  })

  it('falls back to the first real line, skipping fences, rules and table separators', () => {
    expect(titleSource('```\ncode\n```\n---\n|---|---|\n\nFirst sentence here.\nSecond.')).toBe('First sentence here.')
  })

  it('does not read a heading out of a code fence', () => {
    expect(titleSource('```\n# comment\n```\nReal line')).toBe('Real line')
  })
})

describe('noteFileStem', () => {
  it('slugifies a Russian answer opening (markdown marks removed)', () => {
    expect(noteFileStem('Коротко: **поиск не превращает ответ в истину**.\n\nДальше текст.', NOW)).toBe(
      'korotko-poisk-ne-prevrashchaet-otvet-v-istinu'
    )
  })

  it('uses a heading, drops links and urls, keeps digits', () => {
    expect(noteFileStem('# План на 2027 год: [ссылка](https://example.com/x) https://a.b/c\ntext', NOW)).toBe(
      'plan-na-2027-god-ssylka'
    )
  })

  it('strips list markers and quotes', () => {
    expect(noteFileStem('> - Hello, World!', NOW)).toBe('hello-world')
  })

  it('is lowercase ASCII with single hyphens only, whatever the input', () => {
    for (const text of ['  ЁЖ!!  ', 'A__B  C--D', 'Ünïcödé — test', '1. One\n2. Two']) {
      expect(noteFileStem(text, NOW)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  it('cuts a long title at a word boundary within the limit', () => {
    const stem = noteFileStem(
      'Очень длинное название заметки которое никак не помещается в разумную длину имени файла',
      NOW
    )

    expect(stem.length).toBeLessThanOrEqual(MAX_STEM_LENGTH)
    expect(stem.endsWith('-')).toBe(false)
    expect('ochen-dlinnoe-nazvanie-zametki-kotoroe-nikak-ne-pomeshchaetsya-v-razumnuyu'.startsWith(stem)).toBe(true)
  })

  it('cuts a single huge word hard', () => {
    expect(noteFileStem('x'.repeat(200), NOW)).toBe('x'.repeat(MAX_STEM_LENGTH))
  })

  it('uses the date when there is nothing to name it by', () => {
    expect(noteFileStem('', NOW)).toBe('note-20261222-1530')
    expect(noteFileStem('🙂🙂 ... ---', NOW)).toBe(fallbackStem(NOW))
    expect(noteFileStem('日本語のみ', NOW)).toBe(fallbackStem(NOW))
  })

  it('gives the same name for the same text', () => {
    const text = 'Тот же текст'

    expect(noteFileStem(text, NOW)).toBe(noteFileStem(text, new Date(2030, 0, 1)))
  })
})
