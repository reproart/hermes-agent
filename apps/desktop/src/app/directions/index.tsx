import { useStore } from '@nanostores/react'
import { useEffect } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { openCardChat } from '@/components/chat/open-card-chat'
import { PageLoader } from '@/components/page-loader'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useI18n } from '@/i18n'
import { type OverviewCard } from '@/lib/direction-cards'
import { RefreshCw } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { loadCalendar } from '@/store/calendar'
import { $overview, loadOverview, updateOverviewCard } from '@/store/directions-overview'
import { $newChatProfile } from '@/store/profile'
import { openWeekReview, refreshWeek } from '@/store/week-review'

import { useRefreshHotkey } from '../hooks/use-refresh-hotkey'
import { OverlayView } from '../overlays/overlay-view'
import { NEW_CHAT_ROUTE } from '../routes'

import { CalendarSection } from './calendar-section'
import { CardGroup } from './card-group'
import { WeekReview } from './week-review'

/**
 * "Today": everything open across all directions, by urgency: overdue, due today,
 * stuck, due this week, then what waits on the user and what agents are carrying. Cards open their chat (or start
 * it) exactly like on a direction's own start screen. "Week" (`?view=week`) is the weekly review of the same cards.
 */
export function DirectionsView({ onClose }: { onClose: () => void }) {
  const copy = useI18n().t.directions
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const state = useStore($overview)

  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'week' ? 'week' : 'today'

  const refresh = () => {
    if (view === 'week') {
      void refreshWeek()
    } else {
      void loadOverview()
      void loadCalendar()
    }
  }

  useEffect(() => {
    void loadOverview()
  }, [])

  useEffect(() => {
    if (view === 'week') {
      void openWeekReview()
    }
  }, [view])

  useRefreshHotkey(refresh)

  const { agents, mine, overdue, soon, stuck, today } = state.overview

  const groups = [
    { cards: overdue, title: copy.overdue, urgent: true },
    { cards: today, title: copy.today },
    { cards: stuck, title: copy.stuck },
    { cards: soon, title: copy.soon },
    { cards: mine, title: copy.mine },
    { cards: agents, title: copy.agents }
  ]

  const nothing = groups.every(group => !group.cards.length)

  const open = (card: OverviewCard) => {
    onClose()
    void openCardChat(card, card.direction, { navigate, pathname })
  }

  const openDirection = (slug: string) => {
    $newChatProfile.set(slug)
    navigate(NEW_CHAT_ROUTE)
  }

  return (
    <OverlayView onClose={onClose}>
      <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col gap-5 overflow-y-auto px-6 pt-[calc(var(--titlebar-height)+1rem)] pb-8">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">{copy.title}</h1>
          <SegmentedControl
            className="mr-2 ml-auto"
            onChange={id => setParams(id === 'week' ? { view: 'week' } : {}, { replace: true })}
            options={[
              { id: 'today', label: copy.today },
              { id: 'week', label: copy.week.tab }
            ]}
            value={view}
          />
          <Button aria-label={copy.refresh} onClick={refresh} size="sm" variant="ghost">
            <RefreshCw />
            {copy.refresh}
          </Button>
        </div>

        {state.status === 'loading' && <PageLoader />}

        {state.status === 'error' && (
          <p className="text-sm text-destructive">
            {copy.loadFailed} {state.error}
          </p>
        )}

        {state.error && state.status === 'ready' && <p className="text-xs text-destructive">{state.error}</p>}

        {state.status === 'ready' && view === 'week' && <WeekReview onClose={onClose} onOpen={open} />}

        {state.status === 'ready' && view === 'today' && (
          <>
            <div className="flex flex-wrap gap-2">
              {state.directions.map(({ counts, slug }) => (
                <button
                  aria-label={`${copy.openDirection} ${slug}`}
                  className="flex items-center gap-2 rounded-md border border-(--ui-stroke-tertiary) px-3 py-1.5 text-sm hover:bg-(--chrome-action-hover)"
                  key={slug}
                  onClick={() => {
                    onClose()
                    openDirection(slug)
                  }}
                  type="button"
                >
                  <span className="font-medium">{slug}</span>
                  <Count label={copy.mine} tone="me" value={counts.mine} />
                  <Count label={copy.agents} tone="agent" value={counts.agents} />
                  <Count label={copy.stuck} tone="stuck" value={counts.stuck} />
                </button>
              ))}
            </div>

            <CalendarSection />

            {nothing && <p className="py-8 text-center text-sm text-(--ui-text-secondary)">{copy.empty}</p>}

            {groups.map(group => (
              <CardGroup
                key={group.title}
                onChange={(card, patch) => void updateOverviewCard(card, patch)}
                onOpen={open}
                {...group}
              />
            ))}
          </>
        )}
      </div>
    </OverlayView>
  )
}

function Count({ label, tone, value }: { label: string; tone: 'agent' | 'me' | 'stuck'; value: number }) {
  if (!value) {
    return null
  }

  return (
    <span
      className={cn(
        'rounded-full px-1.5 text-[0.6875rem] font-medium',
        tone === 'stuck' && 'bg-destructive/15 text-destructive',
        tone === 'agent' && 'bg-primary/15 text-primary',
        tone === 'me' && 'bg-(--ui-bg-quaternary) text-(--ui-text-secondary)'
      )}
      title={label}
    >
      {value}
    </span>
  )
}
