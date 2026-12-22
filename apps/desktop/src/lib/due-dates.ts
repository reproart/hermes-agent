import { formatLocale } from '@/lib/locale-format'

/**
 * Card deadlines are calendar dates ('YYYY-MM-DD'), compared as strings in the user's own time zone:
 * no time of day, so nothing shifts when the zone does.
 */

const pad = (n: number) => String(n).padStart(2, '0')

export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const parse = (date: string): Date => {
  const [y, m, d] = date.split('-').map(Number)

  return new Date(y, m - 1, d)
}

export function addDays(date: string, days: number): string {
  const d = parse(date)

  d.setDate(d.getDate() + days)

  return localDate(d)
}

/** The Monday after `date`. */
export const nextMonday = (date: string): string => addDays(date, ((8 - parse(date).getDay()) % 7) || 7)

/** What a date input yields while the year is still being typed ('0002-01-05') is not a deadline yet. */
export const isDueDate = (value: string): boolean => /^2\d{3}-\d{2}-\d{2}$/.test(value)

export type DueState = 'later' | 'overdue' | 'soon' | 'today'

/** `soon` = within the next seven days. */
export function dueState(due: string, today: string): DueState {
  if (due <= today) {
    return due < today ? 'overdue' : 'today'
  }

  return due <= addDays(today, 7) ? 'soon' : 'later'
}

export function formatDue(due: string, today: string): string {
  const sameYear = due.slice(0, 4) === today.slice(0, 4)

  return parse(due).toLocaleDateString(formatLocale(), {
    day: 'numeric',
    month: 'short',
    ...(dueState(due, today) === 'soon' ? { weekday: 'short' } : {}),
    ...(sameYear ? {} : { year: 'numeric' })
  })
}
