import { atom } from 'nanostores'

import type { OverviewCard } from '@/lib/direction-cards'
import { defaultWeekOffset, type Week, weekAt, type WeekData } from '@/lib/week-review'

import { loadOverview, updateOverviewCard } from './directions-overview'

/** The week being reviewed. The open cards come from `$overview`; this adds what happened in that week. */
export interface WeekReviewState {
  data: null | WeekData
  error: null | string
  /** Weeks from the current one: 0, -1, … */
  offset: number
  week: Week
}

const start = (offset: number): WeekReviewState => ({ data: null, error: null, offset, week: weekAt(new Date(), offset) })

export const $weekReview = atom<WeekReviewState>(start(0))

let token = 0

async function loadData() {
  const mine = ++token
  const { week } = $weekReview.get()

  try {
    const data = await window.hermesDesktop.api<WeekData>({
      path: `/api/plugins/kanban/review?since=${week.since}&until=${week.until}`
    })

    if (mine === token) {
      $weekReview.set({ ...$weekReview.get(), data, error: null })
    }
  } catch (err) {
    if (mine === token) {
      $weekReview.set({ ...$weekReview.get(), error: err instanceof Error ? err.message : String(err) })
    }
  }
}

export function showWeek(offset: number) {
  $weekReview.set(start(Math.min(0, offset)))

  return loadData()
}

/** Open the page: the week that is worth reviewing today. */
export const openWeekReview = () => showWeek(defaultWeekOffset(new Date()))

export const refreshWeek = () => Promise.all([loadOverview(), loadData()])

/** Change a card on the review page, then show the week as it became. */
export async function updateWeekCard(card: OverviewCard, patch: Parameters<typeof updateOverviewCard>[1]) {
  const ok = await updateOverviewCard(card, patch)

  await loadData()

  return ok
}
