import { useStore } from '@nanostores/react'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { DueChip } from '@/components/chat/due-chip'
import { openCardChat } from '@/components/chat/open-card-chat'
import { PageLoader } from '@/components/page-loader'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { type OverviewCard } from '@/lib/direction-cards'
import { cardOwner } from '@/lib/direction-cards'
import { CircleIcon, MessageCircle, RefreshCw } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { $overview, loadOverview, updateOverviewCard } from '@/store/directions-overview'
import { $newChatProfile } from '@/store/profile'

import { useRefreshHotkey } from '../hooks/use-refresh-hotkey'
import { OverlayView } from '../overlays/overlay-view'
import { NEW_CHAT_ROUTE } from '../routes'

/**
 * "Today": everything open across all directions, by urgency: overdue, due today,
 * stuck, due this week, then what waits on the user and what agents are carrying. Cards open their chat (or start
 * it) exactly like on a direction's own start screen.
 */
export function DirectionsView({ onClose }: { onClose: () => void }) {
  const copy = useI18n().t.directions
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const state = useStore($overview)

  useEffect(() => {
    void loadOverview()
  }, [])

  useRefreshHotkey(() => void loadOverview())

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
          <Button aria-label={copy.refresh} onClick={() => void loadOverview()} size="sm" variant="ghost">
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

        {state.status === 'ready' && (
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

            {nothing && <p className="py-8 text-center text-sm text-(--ui-text-secondary)">{copy.empty}</p>}

            {groups.map(group => (
              <Group key={group.title} onOpen={open} {...group} />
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

function Group({
  cards,
  onOpen,
  title,
  urgent = false
}: {
  cards: OverviewCard[]
  onOpen: (card: OverviewCard) => void
  title: string
  urgent?: boolean
}) {
  const copy = useI18n().t.direction

  if (!cards.length) {
    return null
  }

  return (
    <section className="flex flex-col gap-1">
      <h2
        className={cn(
          'text-xs font-semibold tracking-wide uppercase',
          urgent ? 'text-destructive' : 'text-(--ui-text-secondary)'
        )}
      >
        {title} <span className="text-(--ui-text-tertiary)">{cards.length}</span>
      </h2>
      <ul className="flex flex-col">
        {cards.map(card => (
          <li
            className="flex items-center gap-2 rounded-md px-1 py-1.5 hover:bg-(--chrome-action-hover)"
            key={`${card.direction}:${card.id}`}
          >
            <button
              aria-label={`${copy.markDone}: ${card.title}`}
              className="shrink-0 text-(--ui-text-tertiary) hover:text-foreground"
              onClick={() => void updateOverviewCard(card, { status: 'done' })}
              title={copy.markDone}
              type="button"
            >
              <CircleIcon className="size-4" />
            </button>
            <span className="shrink-0 rounded-sm bg-(--ui-bg-quaternary) px-1.5 py-0.5 text-[0.6875rem] text-(--ui-text-secondary)">
              {card.direction}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm">{card.title}</span>
            {card.status !== 'todo' && card.status !== 'ready' && (
              <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{card.status}</span>
            )}
            <DueChip
              due={card.due_date ?? null}
              onPick={due => void updateOverviewCard(card, { due_date: due ?? '' })}
            />
            <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">
              {cardOwner(card) === 'agent' ? copy.agent : copy.me}
            </span>
            <Button
              aria-label={card.chat_session_id ? copy.openChat : copy.startChat}
              onClick={() => onOpen(card)}
              size="icon-xs"
              title={card.chat_session_id ? copy.openChat : copy.startChat}
              variant={card.chat_session_id ? 'secondary' : 'ghost'}
            >
              <MessageCircle />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
