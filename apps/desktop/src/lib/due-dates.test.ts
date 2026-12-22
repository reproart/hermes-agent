import { describe, expect, it } from 'vitest'

import { type OverviewCard, planOverview } from './direction-cards'
import { addDays, dueState, isDueDate, localDate, nextMonday } from './due-dates'

describe('due dates', () => {
  it('are local calendar days, across months and clock changes', () => {
    expect(localDate(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15')
  })

  it('know the coming Monday, never the same day', () => {
    expect(nextMonday('2026-12-22')).toBe('2026-12-28') // Tuesday
    expect(nextMonday('2026-12-27')).toBe('2026-12-28') // Sunday
    expect(nextMonday('2026-12-28')).toBe('2027-01-04') // Monday
  })

  it('are overdue only once the day is over', () => {
    expect(['2026-12-21', '2026-12-22', '2026-12-29', '2026-12-30'].map(d => dueState(d, '2026-12-22'))).toEqual([
      'overdue',
      'today',
      'soon',
      'later'
    ])
  })

  it('ignore a year that is still being typed', () => {
    expect(['0002-01-05', '', '2027-01-05'].map(isDueDate)).toEqual([false, false, true])
  })
})

it('planOverview puts every open card in exactly one group, the most urgent one', () => {
  const card = (id: string, due_date: null | string, patch: Partial<OverviewCard> = {}): OverviewCard => ({
    assignee: null,
    body: null,
    chat_session_id: null,
    direction: 'acme',
    due_date,
    id,
    priority: 0,
    status: 'todo',
    title: id,
    ...patch
  })

  const plan = planOverview(
    [
      card('late2', '2026-12-20'),
      card('late1', '2026-12-01', { status: 'blocked' }),
      card('now', '2026-12-22', { assignee: 'acme' }),
      card('week', '2026-12-25'),
      card('far', '2027-06-01'),
      card('none', null, { assignee: 'acme' }),
      card('stuck', null, { status: 'blocked' }),
      card('done', '2026-12-01', { status: 'done' })
    ],
    '2026-12-22'
  )

  expect(Object.fromEntries(Object.entries(plan).map(([k, cards]) => [k, cards.map((c: OverviewCard) => c.id)]))).toEqual({
    agents: ['none'],
    mine: ['far'],
    overdue: ['late1', 'late2'],
    soon: ['week'],
    stuck: ['stuck'],
    today: ['now']
  })
})
