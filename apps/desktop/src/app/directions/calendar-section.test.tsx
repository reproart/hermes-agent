import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { dayStart } from '@/lib/calendar'
import { addDays, localDate } from '@/lib/due-dates'
import { $hiddenCalendars, setCalendarOn } from '@/store/calendar'
import { $newCard } from '@/store/new-card'

import { CalendarSection } from './calendar-section'

const events = vi.fn()
const openSettings = vi.fn()
const today = localDate(new Date())

const event = (title: string, date: string, calendarId = 'work') => ({
  allDay: false,
  calendar: calendarId,
  calendarId,
  endMs: dayStart(date) + 11 * 3_600_000,
  id: title,
  location: 'Room 5',
  startMs: dayStart(date) + 10 * 3_600_000,
  title
})

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  window.hermesDesktop = { calendar: { events, openSettings } } as never
  events.mockResolvedValue({ events: [event('Call', today), event('Trip', addDays(today, 3))], status: 'ok' })
  setCalendarOn(false)
  $hiddenCalendars.set([])
  $newCard.set(null)
})

afterEach(cleanup)

it('asks for nothing until it is turned on', async () => {
  render(<CalendarSection />)
  expect(events).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Show my calendar' }))
  expect(await screen.findByText('Call')).toBeTruthy()
  expect(screen.queryByText('Trip')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Next 7 days: 1' }))
  expect(screen.getByText('Trip')).toBeTruthy()
})

it('is absent where the system has no calendar for us', () => {
  window.hermesDesktop = {} as never
  expect(render(<CalendarSection />).container.childElementCount).toBe(0)
})

it('makes a card with the date of the event', async () => {
  setCalendarOn(true)
  render(<CalendarSection />)
  fireEvent.click(await screen.findByRole('button', { name: /Call/ }))

  expect($newCard.get()).toMatchObject({ due: today, title: 'Call' })
  expect($newCard.get()?.body).toContain('Room 5')
})

it('a refusal leads to System Settings, and hidden calendars stay hidden', async () => {
  events.mockResolvedValueOnce({ status: 'denied' })
  setCalendarOn(true)
  // The section loads again when it opens.
  events.mockResolvedValueOnce({ status: 'denied' })
  render(<CalendarSection />)
  fireEvent.click(await screen.findByRole('button', { name: 'Open System Settings' }))
  expect(openSettings).toHaveBeenCalled()

  $hiddenCalendars.set(['work'])
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No events today.')).toBeTruthy()
})
