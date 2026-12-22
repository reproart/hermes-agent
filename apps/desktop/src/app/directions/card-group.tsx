import { DueChip } from '@/components/chat/due-chip'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { cardOwner, type OverviewCard } from '@/lib/direction-cards'
import { Archive, CircleIcon, MessageCircle } from '@/lib/icons'
import { cn } from '@/lib/utils'

/** A titled list of open cards from any direction, with their quick actions; nothing when it is empty. */
export function CardGroup<T extends OverviewCard>({
  cards,
  note,
  onArchive,
  onChange,
  onOpen,
  title,
  urgent = false
}: {
  cards: readonly T[]
  /** A short remark shown before the card's controls. */
  note?: (card: T) => string
  /** Offers to put the card away. */
  onArchive?: (card: T) => void
  onChange: (card: T, patch: { due_date?: string; repeat?: string; status?: 'done' }) => void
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
              onClick={() => onChange(card, { status: 'done' })}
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
              <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{copy.statuses[card.status] ?? card.status}</span>
            )}
            {note && <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{note(card)}</span>}
            <DueChip
              due={card.due_date ?? null}
              onPick={due => onChange(card, { due_date: due ?? '' })}
              onRepeat={repeat => onChange(card, { repeat: repeat ?? '' })}
              repeat={card.repeat}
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
            {onArchive && (
              <Button
                aria-label={`${copy.archive}: ${card.title}`}
                onClick={() => onArchive(card)}
                size="icon-xs"
                title={copy.archive}
                variant="ghost"
              >
                <Archive />
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
