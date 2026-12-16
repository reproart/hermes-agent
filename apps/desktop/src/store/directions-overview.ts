import { atom } from 'nanostores'

import { boardCards, type BoardColumn, groupOverview, type Overview, type OverviewCard } from '@/lib/direction-cards'

/**
 * Cross-direction overview: the open cards of every kanban board (one board per
 * direction) in one place. Boards live in the shared Hermes root, so this reads
 * them all from the primary backend without spawning per-profile backends.
 */

const KANBAN = '/api/plugins/kanban'

export interface OverviewState {
  directions: { counts: { agents: number; mine: number; stuck: number }; slug: string }[]
  error: null | string
  overview: Overview
  status: 'error' | 'idle' | 'loading' | 'ready'
}

const EMPTY: Overview = { agents: [], mine: [], stuck: [] }

export const $overview = atom<OverviewState>({ directions: [], error: null, overview: EMPTY, status: 'idle' })

const api = <T>(path: string) => window.hermesDesktop.api<T>({ path })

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

    $overview.set({ directions, error: null, overview: groupOverview(perBoard.flat()), status: 'ready' })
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
