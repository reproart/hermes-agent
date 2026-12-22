import { describe, expect, it } from 'vitest'

import type { OverviewCard } from './direction-cards'
import { planOverview } from './direction-cards'
import { defaultWeekOffset, planWeek, QUIET_DAYS, weekAt, weekPrompt } from './week-review'

const NOW = new Date(2026, 11, 23, 15) // a Wednesday
const daysAgo = (days: number) => NOW.getTime() / 1000 - days * 86_400

const card = (id: string, over: Partial<OverviewCard> = {}): OverviewCard => ({
  assignee: null,
  body: null,
  chat_session_id: null,
  direction: 'acme',
  id,
  priority: 0,
  status: 'todo',
  title: id,
  ...over
})

const plan = (cards: OverviewCard[], moved: Record<string, number>) =>
  planWeek(planOverview(cards, '2026-12-23'), { acme: moved }, NOW.getTime())

const ids = (cards: readonly OverviewCard[]) => cards.map(c => c.id)

describe('weekAt', () => {
  it('runs Monday to Sunday, also when today is Sunday, and across a year', () => {
    expect(weekAt(NOW, 0)).toMatchObject({ from: '2026-12-21', to: '2026-12-27' })
    expect(weekAt(new Date(2026, 11, 27, 23), 0)).toMatchObject({ from: '2026-12-21' })
    expect(weekAt(new Date(2027, 0, 4), -1)).toMatchObject({ from: '2026-12-28', to: '2027-01-03' })
  })

  it('leaves no gap between neighbouring weeks', () => {
    expect(weekAt(NOW, -1).until).toBe(weekAt(NOW, 0).since)
  })

  it('starts with the finished week on Monday', () => {
    expect(defaultWeekOffset(new Date(2026, 11, 21))).toBe(-1)
    expect(defaultWeekOffset(NOW)).toBe(0)
  })
})

describe('planWeek', () => {
  it('calls a card forgotten only when nobody has it in hand', () => {
    const old = daysAgo(QUIET_DAYS + 1)

    const cards = [
      card('fresh'),
      card('old'),
      card('older'),
      card('planned', { due_date: '2027-03-01' }),
      card('reminder', { reminder_at: NOW.getTime() / 1000 + 60 }),
      card('running', { assignee: 'acme', status: 'running' }),
      card('unknown')
    ]

    const { quiet } = plan(cards, {
      fresh: daysAgo(1),
      old,
      older: daysAgo(40),
      planned: old,
      reminder: old,
      running: old
    })

    expect(quiet.map(c => [c.id, c.quietDays])).toEqual([
      ['older', 40],
      ['old', QUIET_DAYS + 1]
    ])
  })

  it('puts a card in one group only', () => {
    const moved = { blocked: daysAgo(30), late: daysAgo(30), next: daysAgo(30) }

    const week = plan(
      [
        card('late', { due_date: '2026-12-01' }),
        card('next', { due_date: '2026-12-23' }),
        card('blocked', { status: 'blocked' })
      ],
      moved
    )

    expect([ids(week.overdue), ids(week.ahead), ids(week.stuck), ids(week.quiet)]).toEqual([
      ['late'],
      ['next'],
      ['blocked'],
      []
    ])
  })
})

describe('weekPrompt', () => {
  it('lists the week, leaves empty groups out and caps long ones', () => {
    const done = Array.from({ length: 45 }, (_, i) => ({
      assignee: null,
      board: 'home',
      chat_session_id: null,
      completed_at: 1,
      id: `d${i}`,
      result: i ? '' : 'paid',
      title: `task ${i}`
    }))

    const text = weekPrompt(
      weekAt(NOW, 0),
      { activity: {}, added: 0, done },
      plan([card('late', { due_date: '2026-12-01' })], {})
    )

    expect(text).toContain('- [home] task 0: paid')
    expect(text).toContain('- … and 5 more')
    expect(text).toContain('- [acme] late (due 2026-12-01)')
    expect(text).not.toContain('Stuck')
  })
})
