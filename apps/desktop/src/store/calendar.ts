import { atom } from 'nanostores'

import { type CalendarEvent, dayStart } from '@/lib/calendar'
import { addDays, localDate } from '@/lib/due-dates'
import { persistBoolean, persistStringArray, storedBoolean, storedStringArray } from '@/lib/storage'

/** The user's own calendar on the Today page: read only, on this Mac only, and only after they turn it on. */

const ON_KEY = 'hermes:calendar:on'
const HIDDEN_KEY = 'hermes:calendar:hidden'

/** Today and the seven days after it, like the cards. */
export const CALENDAR_DAYS = 8

export interface CalendarState {
  error: null | string
  events: CalendarEvent[]
  status: 'denied' | 'error' | 'idle' | 'loading' | 'ready'
}

const IDLE: CalendarState = { error: null, events: [], status: 'idle' }

export const $calendarOn = atom(storedBoolean(ON_KEY, false))
export const $hiddenCalendars = atom<string[]>(storedStringArray(HIDDEN_KEY))
export const $calendar = atom<CalendarState>(IDLE)

export const calendarSupported = () => Boolean(window.hermesDesktop?.calendar)

let token = 0

export async function loadCalendar() {
  if (!$calendarOn.get() || !window.hermesDesktop?.calendar) {
    return
  }

  const mine = ++token
  const today = localDate(new Date())
  const previous = $calendar.get()

  $calendar.set({ ...previous, status: previous.status === 'ready' ? 'ready' : 'loading' })

  const result = await window.hermesDesktop.calendar
    .events({ endMs: dayStart(addDays(today, CALENDAR_DAYS)), startMs: dayStart(today) })
    .catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err), status: 'error' as const }))

  if (mine === token) {
    $calendar.set(
      result.status === 'ok'
        ? { error: null, events: result.events, status: 'ready' }
        : { error: result.status === 'error' ? result.error : null, events: [], status: result.status }
    )
  }
}

export function setCalendarOn(on: boolean) {
  $calendarOn.set(on)
  persistBoolean(ON_KEY, on)
  token++
  $calendar.set(IDLE)
  void loadCalendar()
}

export function toggleCalendar(id: string) {
  const hidden = $hiddenCalendars.get()
  const next = hidden.includes(id) ? hidden.filter(item => item !== id) : [...hidden, id]

  $hiddenCalendars.set(next)
  persistStringArray(HIDDEN_KEY, next)
}
