import { useStore } from '@nanostores/react'
import { useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { startChatWith } from '@/components/chat/start-chat'
import { PageLoader } from '@/components/page-loader'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import type { OverviewCard } from '@/lib/direction-cards'
import { formatDue, localDate } from '@/lib/due-dates'
import { CheckCircle2, ChevronLeft, ChevronRight, Sparkles } from '@/lib/icons'
import { localeDateFormat } from '@/lib/locale-format'
import { type DoneCard, planWeek, weekPrompt } from '@/lib/week-review'
import { $pendingCardChat } from '@/store/direction'
import { $overview } from '@/store/directions-overview'
import { notify } from '@/store/notifications'
import { $weekReview, showWeek, updateWeekCard } from '@/store/week-review'

import { CardGroup } from './card-group'

/** Finished cards shown before "show all": the decisions below are the point of a review. */
const DONE_PREVIEW = 8

const weekFormat = localeDateFormat({ day: 'numeric', month: 'long', year: 'numeric' })

/** The status to give a card back when putting it away is undone (anything else is the worker's to set). */
const RESTORABLE = new Set(['ready', 'todo', 'triage'])

/** The weekly review: what got done, then every open card that needs a decision, then what is ahead. */
export function WeekReview({ onClose, onOpen }: { onClose: () => void; onOpen: (card: OverviewCard) => void }) {
  const copy = useI18n().t.directions
  const { data, error, offset, week } = useStore($weekReview)
  const { overview } = useStore($overview)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const plan = useMemo(() => planWeek(overview, data?.activity ?? {}, Date.now()), [data, overview])
  const today = localDate(new Date())

  const change = (card: OverviewCard, patch: { due_date?: string; repeat?: string; status?: 'done' }) => void updateWeekCard(card, patch)

  const archive = async (card: OverviewCard) => {
    if (await updateWeekCard(card, { status: 'archived' })) {
      const status = RESTORABLE.has(card.status) ? card.status : 'todo'

      notify({
        action: { label: copy.week.undo, onClick: () => void updateWeekCard(card, { status }) },
        kind: 'success',
        message: copy.week.archived(card.title)
      })
    }
  }

  const discuss = () => {
    if (data) {
      onClose()
      // A card chat that was prepared but never sent must not get bound to this one.
      $pendingCardChat.set(null)
      startChatWith(weekPrompt(week, data, plan), 'default', { navigate, pathname })
    }
  }

  const shared = { onChange: change, onOpen }
  const nothing = data && !data.done.length && Object.values(plan).every(cards => !cards.length)

  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <Button aria-label={copy.week.previous} onClick={() => void showWeek(offset - 1)} size="icon-xs" variant="ghost">
          <ChevronLeft />
        </Button>
        <span className="text-sm font-medium">
          {weekFormat().formatRange(week.since * 1000, week.until * 1000 - 1)}
        </span>
        <Button
          aria-label={copy.week.next}
          disabled={offset === 0}
          onClick={() => void showWeek(offset + 1)}
          size="icon-xs"
          variant="ghost"
        >
          <ChevronRight />
        </Button>
        {data && (
          <span className="ml-2 text-xs text-(--ui-text-tertiary)">
            {copy.week.summary(data.done.length, data.added)}
          </span>
        )}
        <Button className="ml-auto" disabled={!data} onClick={discuss} size="sm" variant="secondary">
          <Sparkles />
          {copy.week.discuss}
        </Button>
      </div>

      {error && (
        <p className="text-sm text-destructive">
          {copy.loadFailed} {error}
        </p>
      )}

      {!data && !error && <PageLoader />}

      {data && (
        <>
          {nothing && <p className="py-8 text-center text-sm text-(--ui-text-secondary)">{copy.week.empty}</p>}
          <DoneList cards={data.done} key={week.from} today={today} />
          <CardGroup {...shared} cards={plan.overdue} title={copy.overdue} urgent />
          <CardGroup {...shared} cards={plan.stuck} title={copy.stuck} />
          <CardGroup
            {...shared}
            cards={plan.quiet}
            note={card => copy.week.quietFor(card.quietDays)}
            onArchive={card => void archive(card)}
            title={copy.week.quiet}
          />
          <CardGroup {...shared} cards={plan.ahead} title={copy.soon} />
        </>
      )}
    </>
  )
}

function DoneList({ cards, today }: { cards: readonly DoneCard[]; today: string }) {
  const copy = useI18n().t.directions.week
  const [all, setAll] = useState(false)

  if (!cards.length) {
    return null
  }

  return (
    <section className="flex flex-col gap-1">
      <h2 className="text-xs font-semibold tracking-wide text-(--ui-text-secondary) uppercase">
        {copy.done} <span className="text-(--ui-text-tertiary)">{cards.length}</span>
      </h2>
      <ul className="flex flex-col">
        {(all ? cards : cards.slice(0, DONE_PREVIEW)).map(card => (
          <li className="flex items-start gap-2 px-1 py-1.5" key={`${card.board}:${card.id}`}>
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-(--ui-text-tertiary)" />
            <span className="shrink-0 rounded-sm bg-(--ui-bg-quaternary) px-1.5 py-0.5 text-[0.6875rem] text-(--ui-text-secondary)">
              {card.board}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{card.title}</span>
              {card.result && <span className="line-clamp-2 text-xs text-(--ui-text-tertiary)">{card.result}</span>}
            </span>
            <span className="shrink-0 pt-0.5 text-[0.6875rem] text-(--ui-text-tertiary)">
              {formatDue(localDate(new Date(card.completed_at * 1000)), today)}
            </span>
          </li>
        ))}
      </ul>
      {!all && cards.length > DONE_PREVIEW && (
        <Button className="self-start" onClick={() => setAll(true)} size="xs" variant="text">
          {copy.showAll(cards.length)}
        </Button>
      )}
    </section>
  )
}
