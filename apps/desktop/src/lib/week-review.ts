/**
 * The weekly review: what got done in a calendar week, and what in the open cards needs a decision
 * (overdue, stuck, forgotten) or comes next.
 */

import type { OverviewCard, OverviewPlan } from '@/lib/direction-cards'
import { addDays, localDate } from '@/lib/due-dates'

/** An open card without a deadline that nobody touched for this long is forgotten. */
export const QUIET_DAYS = 14

const DAY_S = 86_400

export interface DoneCard {
  assignee: null | string
  board: string
  chat_session_id: null | string
  /** Epoch seconds. */
  completed_at: number
  id: string
  /** What was handed over when it was finished ('' when nothing). */
  result: string
  title: string
}

export interface WeekData {
  /** Board → open card → when it last moved (epoch seconds). */
  activity: Record<string, Record<string, number>>
  added: number
  done: DoneCard[]
}

export interface Week {
  /** Monday and Sunday, 'YYYY-MM-DD'. */
  from: string
  /** Epoch seconds, [since, until). */
  since: number
  to: string
  until: number
}

const midnight = (date: string) => Math.floor(new Date(`${date}T00:00:00`).getTime() / 1000)

/** The calendar week (Monday to Sunday, local time) `offset` weeks from the one `now` is in. */
export function weekAt(now: Date, offset: number): Week {
  const from = addDays(localDate(now), -((now.getDay() + 6) % 7) + offset * 7)

  return { from, since: midnight(from), to: addDays(from, 6), until: midnight(addDays(from, 7)) }
}

/** On Monday the week worth reviewing is the one that just ended. */
export const defaultWeekOffset = (now: Date): number => (now.getDay() === 1 ? -1 : 0)

export interface QuietCard extends OverviewCard {
  quietDays: number
}

export interface WeekPlan {
  /** Due today or within the next seven days. */
  ahead: OverviewCard[]
  overdue: OverviewCard[]
  quiet: QuietCard[]
  stuck: OverviewCard[]
}

/** Each open card in at most one group; quiet ones longest-forgotten first. */
export function planWeek(plan: OverviewPlan, activity: WeekData['activity'], nowMs: number): WeekPlan {
  const quiet = [...plan.mine, ...plan.agents].flatMap(card => {
    const moved = activity[card.direction]?.[card.id]

    // A later deadline, a reminder ahead or a running worker means somebody has it in hand.
    if (
      moved === undefined ||
      card.due_date ||
      card.status === 'running' ||
      card.status === 'scheduled' ||
      (card.reminder_at ?? 0) * 1000 > nowMs
    ) {
      return []
    }

    const quietDays = Math.floor((nowMs / 1000 - moved) / DAY_S)

    return quietDays >= QUIET_DAYS ? [{ ...card, quietDays }] : []
  })

  return {
    ahead: [...plan.today, ...plan.soon],
    overdue: plan.overdue,
    quiet: quiet.sort((a, b) => b.quietDays - a.quietDays),
    stuck: plan.stuck
  }
}

/** Lines per group put into the agent's message; the rest is only counted. */
const MAX_LINES = 40

/** The first message of a review chat: what to do, then the week itself. Written for the model, so not translated. */
export function weekPrompt(week: Week, data: WeekData, plan: WeekPlan): string {
  const section = <T>(title: string, items: readonly T[], line: (item: T) => string) =>
    items.length
      ? [
          `## ${title} (${items.length})`,
          ...items.slice(0, MAX_LINES).map(item => `- ${line(item)}`),
          ...(items.length > MAX_LINES ? [`- … and ${items.length - MAX_LINES} more`] : []),
          ''
        ]
      : []

  const open = (card: OverviewCard) => `[${card.direction}] ${card.title}${card.due_date ? ` (due ${card.due_date})` : ''}`

  return [
    `Help me with my weekly review for ${week.from} – ${week.to}. Answer in the language of the cards.`,
    'Briefly sum up what got done, point out what is slipping, and suggest three priorities for the next week. For overdue, stuck and forgotten cards propose what to do with each: do, reschedule, hand over or drop. Ask me before changing any card. The name in brackets is the direction whose board the card is on; your `cards` tool reaches only the board of your own profile.',
    '',
    ...section('Done', data.done, card => `[${card.board}] ${card.title}${card.result ? `: ${card.result}` : ''}`),
    ...section('Overdue', plan.overdue, open),
    ...section('Stuck', plan.stuck, open),
    ...section('Forgotten', plan.quiet, card => `${open(card)}, no change for ${card.quietDays} days`),
    ...section('Next 7 days', plan.ahead, open)
  ]
    .join('\n')
    .trimEnd()
}
