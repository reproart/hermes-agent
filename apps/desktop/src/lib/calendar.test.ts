import { expect, it } from 'vitest'

import { type CalendarEvent, dayStart, eventsByDay } from './calendar'

const HOUR = 3_600_000

const event = (title: string, startMs: number, endMs: number, allDay = false): CalendarEvent => ({
  allDay,
  calendar: 'c',
  calendarId: 'c',
  endMs,
  id: title,
  location: '',
  startMs,
  title
})

it('puts events on their days, all-day first, and long ones on each day', () => {
  const day = dayStart('2026-12-22')
  const next = dayStart('2026-12-23')

  const events = [
    event('call', day + 10 * HOUR, day + 11 * HOUR),
    event('trip', day, next + 24 * HOUR - 1000, true),
    event('night', day + 23 * HOUR, next + HOUR),
    event('ends at midnight', day + 22 * HOUR, next),
    event('reminder', next, next)
  ]

  expect(eventsByDay(events, '2026-12-22', 7).map(({ date, events: own }) => [date, own.map(e => e.title)])).toEqual([
    ['2026-12-22', ['trip', 'call', 'ends at midnight', 'night']],
    ['2026-12-23', ['trip', 'night', 'reminder']]
  ])
})
