import { atom } from 'nanostores'

import {
  boardCards,
  type BoardColumn,
  directionBoardSlug,
  groupOverview,
  type OverviewCard,
  type OverviewPlan,
  planOverview
} from '@/lib/direction-cards'
import { localDate } from '@/lib/due-dates'
import { $direction, loadDirection } from '@/store/direction'

/**
 * Cross-direction overview: the open cards of every kanban board (one board per
 * direction) in one place. Boards live in the shared Hermes root, so this reads
 * them all from the primary backend without spawning per-profile backends.
 */

const KANBAN = '/api/plugins/kanban'

export interface OverviewState {
  directions: { counts: { agents: number; mine: number; stuck: number }; slug: string }[]
  error: null | string
  overview: OverviewPlan
  status: 'error' | 'idle' | 'loading' | 'ready'
}

const EMPTY: OverviewPlan = { agents: [], mine: [], overdue: [], soon: [], stuck: [], today: [] }

export const $overview = atom<OverviewState>({ directions: [], error: null, overview: EMPTY, status: 'idle' })

const api = <T>(path: string, method = 'GET', body?: unknown) => window.hermesDesktop.api<T>({ body, method, path })

let token = 0

export async function loadOverview() {
  const mine = ++token
  const previous = $overview.get()

  $overview.set({ ...previous, error: null, status: previous.status === 'ready' ? 'ready' : 'loading' })

  try {
    const { boards } = await api<{ boards: { slug: string }[] }>(`${KANBAN}/boards`)

    const perBoard = await Promise.all(
      boards.map(async ({ slug }) => {
        const board = await api<{ columns: BoardColumn[] }>(`${KANBAN}/board?board=${encodeURIComponent(slug)}`)

        return boardCards(board.columns, { showDone: false }).map<OverviewCard>(card => ({ ...card, direction: slug }))
      })
    )

    if (mine !== token) {
      return
    }

    const directions = boards.map(({ slug }, i) => {
      const groups = groupOverview(perBoard[i])

      return {
        counts: { agents: groups.agents.length, mine: groups.mine.length, stuck: groups.stuck.length },
        slug
      }
    })

    $overview.set({ directions, error: null, overview: planOverview(perBoard.flat(), localDate(new Date())), status: 'ready' })
  } catch (err) {
    if (mine === token) {
      // Keep what is already on screen; only a cold failure shows the error state.
      $overview.set({
        ...$overview.get(),
        error: err instanceof Error ? err.message : String(err),
        status: $overview.get().status === 'ready' ? 'ready' : 'error'
      })
    }
  }
}

/** Change a card from the overview (deadline, status), then show what the server has; a failure is reported next to it. */
export async function updateOverviewCard(card: OverviewCard, patch: { due_date?: string; repeat?: string; status?: string }): Promise<boolean> {
  let failure: null | string = null

  try {
    await api(
      `${KANBAN}/tasks/${encodeURIComponent(card.id)}?board=${encodeURIComponent(card.direction)}`,
      'PATCH',
      patch
    )
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err)
  }

  // The direction's own board may be mounted under this page.
  const { profile } = $direction.get()

  if (profile && directionBoardSlug(profile) === card.direction) {
    void loadDirection(profile)
  }

  await loadOverview()

  if (failure) {
    $overview.set({ ...$overview.get(), error: failure })
  }

  return !failure
}
