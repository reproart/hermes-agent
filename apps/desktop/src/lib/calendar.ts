import { addDays, localDate } from '@/lib/due-dates'

export interface CalendarEvent {
  allDay: boolean
  calendar: string
  calendarId: string
  endMs: number
  id: string
  location: string
  startMs: number
  title: string
}

export interface CalendarDay {
  date: string
  events: CalendarEvent[]
}

export const dayStart = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number)

  return new Date(y, m - 1, d).getTime()
}

/** The events of each day from `from`, all-day ones first. An event over several days is in each of them; empty days are left out. */
export function eventsByDay(events: readonly CalendarEvent[], from: string, days: number): CalendarDay[] {
  return Array.from({ length: days }, (_, i) => addDays(from, i))
    .map(date => {
      const start = dayStart(date)
      const end = dayStart(addDays(date, 1))

      return {
        date,
        events: events
          .filter(event => event.startMs < end && (event.endMs > start || event.startMs >= start))
          .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMs - b.startMs)
      }
    })
    .filter(day => day.events.length > 0)
}

export const eventDate = (event: CalendarEvent): string => localDate(new Date(event.startMs))
