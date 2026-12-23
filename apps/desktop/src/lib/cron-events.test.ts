import { expect, it } from 'vitest'

import { TRANSLATIONS } from '@/i18n/catalog'

import { type EventDraft, eventDraft, eventErrorText, eventSchedule, eventText, NEW_EVENT } from './cron-events'

const file = (over: Partial<EventDraft>) => eventSchedule({ ...NEW_EVENT, folder: '/in box/', ...over })

it('writes file types the way the engine reads them', () => {
  expect(file({})).toBe('on file /in box/*')
  expect(file({ kinds: '.PDF' })).toBe('on file /in box/*.pdf')
  expect(file({ deep: true, kinds: 'pdf, docx;pdf' })).toBe('on file /in box/**/*.{pdf,docx}')
  expect(file({ kinds: 'Invoice*.pdf' })).toBe('on file /in box/Invoice*.pdf')
})

it('shows a stored schedule in the form as it was typed', () => {
  const kinds = (pattern: string) => eventDraft({ folder: '/a', kind: 'event', on: 'file', pattern }).kinds

  expect(['*', '*.pdf', '*.{pdf,docx}', 'Invoice*.pdf'].map(kinds)).toEqual(['', 'pdf', 'pdf, docx', 'Invoice*.pdf'])
})

it('writes topics and deadlines', () => {
  expect(eventSchedule({ ...NEW_EVENT, on: 'feed', topic: ' electric  cars ' })).toBe('on feed electric cars')
  expect(eventSchedule({ ...NEW_EVENT, on: 'feed' })).toBe('on feed')
  expect(eventSchedule({ ...NEW_EVENT, at: '08:30', days: 1, on: 'card' })).toBe('on card due 1d at 08:30')
})

it('names an event in the interface language', () => {
  const e = TRANSLATIONS.ru.cron.events

  expect(eventText({ folder: '/u/Загрузки', on: 'file', pattern: '*.pdf' }, e)).toBe('Новый файл в «Загрузки»: pdf')
  expect(eventText({ on: 'card', at: '09:00', days: 1 }, e)).toBe('За 1 день до срока карточки, в 09:00')
})

it('says a known problem in the interface language and passes on any other', () => {
  const e = TRANSLATIONS.ru.cron.events
  const failed = (detail: object) => eventErrorText(new Error(`400: ${JSON.stringify({ detail })}`), e)

  expect(failed({ code: 'no_feeds', message: 'There are no feeds yet.' })).toBe(e.errors.no_feeds)
  expect(failed({ code: 'other', message: 'Write it so.' })).toBe('Write it so.')
  expect(eventErrorText(new Error('500: boom'), e)).toBeNull()
  expect(eventErrorText({ code: 'folder', text: 'x' }, e)).toBe(e.errors.folder)
})
