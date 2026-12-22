import { useStore } from '@nanostores/react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { DIRECTIONS_ROUTE } from '@/app/routes'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import {
  cardIsDone,
  type CardOwner,
  cardOwner,
  defaultReminderLocal,
  directionBoardSlug,
  type DirectionCard,
  formatBytes,
  mailLink,
  parseReminderLocal,
  reminderPending
} from '@/lib/direction-cards'
import { openExternalLink } from '@/lib/external-link'
import {
  Archive,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleIcon,
  MessageCircle,
  Pencil,
  Plus,
  Trash2,
  X
} from '@/lib/icons'
import { normalizeOrLocalPreviewTarget } from '@/lib/local-preview'
import { localeDateFormat } from '@/lib/locale-format'
import { cn } from '@/lib/utils'
import {
  $direction,
  $showCompleted,
  addCardComment,
  archiveCards,
  attachFilesToCard,
  type CardAttachment,
  type CardComment,
  type CardDetails,
  clearCardReminder,
  createCard,
  deleteCard,
  deleteCardAttachment,
  deleteCardComment,
  type DeliveryTarget,
  dropCard,
  editCardComment,
  loadCardDetails,
  loadDeliveryTargets,
  loadDirection,
  moveCard,
  moveCardToDirection,
  renameCard,
  retryCard,
  setCardBody,
  setCardDone,
  setCardDue,
  setCardOwner,
  setCardReminder,
  setCardRepeat,
  setShowCompleted
} from '@/store/direction'
import { $cardToOpen } from '@/store/open-target'
import { setPreviewTarget } from '@/store/preview'
import {
  $activeGatewayProfile,
  $newChatProfile,
  $profiles,
  normalizeProfileKey,
  refreshActiveProfile
} from '@/store/profile'

import { DueChip } from './due-chip'
import { Intro, type IntroProps } from './intro'
import { openCardChat } from './open-card-chat'
import { OwnerChip } from './owner-chip'

/**
 * The new-chat start screen: the cards of the current direction (profile).
 * Each card is for the user ("Me") or the agent and has exactly one chat.
 * Falls back to the plain intro only when the board has never loaded (e.g. a
 * backend without the kanban plugin) — a failed action never blanks the list.
 */
export function DirectionBoard({ intro }: { intro?: IntroProps }) {
  const { t } = useI18n()
  const copy = t.direction
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const newChatProfile = useStore($newChatProfile)
  const gatewayProfile = useStore($activeGatewayProfile)
  const state = useStore($direction)
  const showCompleted = useStore($showCompleted)
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState<CardOwner>('me')
  const [dragId, setDragId] = useState<null | string>(null)
  const [overId, setOverId] = useState<null | string>(null)

  useEffect(() => {
    void loadDirection(profile)
  }, [profile])

  // A card picked on the search page: shown with its details open, even among hidden finished ones.
  const cardToOpen = useStore($cardToOpen)
  const [revealed, setRevealed] = useState<null | string>(null)

  useEffect(() => {
    if (cardToOpen?.direction === directionBoardSlug(profile)) {
      setRevealed(cardToOpen.id)
      $cardToOpen.set(null)
    }
  }, [cardToOpen, profile])

  const current = state.profile === profile

  if (state.status === 'error' && current) {
    return (
      <div className="flex flex-col items-center gap-3">
        <Intro {...intro} />
        <p className="max-w-md text-center text-xs text-(--ui-text-secondary)">
          {copy.loadFailed} {state.error}{' '}
          <Button onClick={() => void loadDirection(profile)} size="xs" variant="text">
            {copy.retry}
          </Button>
        </p>
      </div>
    )
  }

  const cards = current ? state.cards : []
  const visible = showCompleted ? cards : cards.filter(card => !cardIsDone(card) || card.id === revealed)
  const doneCount = cards.filter(cardIsDone).length
  const openIds = cards.filter(card => !cardIsDone(card)).map(card => card.id)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const text = title

    setTitle('')
    void createCard(profile, text, owner)
  }

  const openChat = (card: DirectionCard) => void openCardChat(card, profile, { navigate, pathname })

  return (
    <div className="flex w-full max-w-xl flex-col gap-3 px-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-wide text-(--ui-text-secondary) uppercase">{profile}</h2>
        <Button
          aria-label={t.directions.title}
          onClick={() => navigate(DIRECTIONS_ROUTE)}
          size="icon-xs"
          title={t.directions.title}
          variant="ghost"
        >
          <Codicon name="calendar" size="1rem" />
        </Button>
      </div>

      <form className="flex items-center gap-2" onSubmit={submit}>
        <OwnerChip onToggle={() => setOwner(owner === 'me' ? 'agent' : 'me')} owner={owner} />
        <input
          className="min-w-0 flex-1 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-3 py-1.5 text-sm outline-none focus:border-(--ui-stroke-secondary)"
          onChange={event => setTitle(event.target.value)}
          placeholder={copy.placeholder}
          value={title}
        />
        <Button aria-label={copy.add} disabled={!title.trim()} size="sm" type="submit" variant="secondary">
          <Plus />
          {copy.add}
        </Button>
      </form>

      {state.error && state.status === 'ready' && (
        <p className="text-xs text-destructive">
          {copy.actionFailed} {state.error}
        </p>
      )}

      {state.status === 'ready' && visible.length === 0 && (
        <p className="py-6 text-center text-sm text-(--ui-text-secondary)">{copy.empty}</p>
      )}

      <ul className="flex flex-col">
        {visible.map(card => (
          <CardRow
            canMoveDown={openIds.indexOf(card.id) !== -1 && openIds.indexOf(card.id) < openIds.length - 1}
            canMoveUp={openIds.indexOf(card.id) > 0}
            card={card}
            dropping={Boolean(dragId) && overId === card.id && dragId !== card.id}
            key={card.id}
            onDragEnd={() => {
              setDragId(null)
              setOverId(null)
            }}
            onDragOver={() => dragId && !cardIsDone(card) && setOverId(card.id)}
            onDragStart={() => setDragId(card.id)}
            onDrop={() => {
              const dragged = cards.find(c => c.id === dragId)

              setDragId(null)
              setOverId(null)

              if (dragged && !cardIsDone(card)) {
                void dropCard(profile, dragged, card)
              }
            }}
            onOpenChat={() => openChat(card)}
            profile={profile}
            revealed={card.id === revealed}
          />
        ))}
      </ul>

      {doneCount > 0 && (
        <div className="flex items-center gap-3">
          <Button onClick={() => setShowCompleted(!showCompleted)} size="xs" variant="text">
            {showCompleted ? copy.hideCompleted(doneCount) : copy.showCompleted(doneCount)}
          </Button>
          <Button onClick={() => void archiveCards(profile, cards.filter(cardIsDone))} size="xs" variant="text">
            {copy.archiveCompleted(doneCount)}
          </Button>
        </div>
      )}
    </div>
  )
}

function CardRow({
  canMoveDown,
  canMoveUp,
  card,
  dropping,
  onDragEnd,
  onDragOver,
  onDragStart,
  onDrop,
  onOpenChat,
  profile,
  revealed
}: {
  canMoveDown: boolean
  canMoveUp: boolean
  card: DirectionCard
  dropping: boolean
  onDragEnd: () => void
  onDragOver: () => void
  onDragStart: () => void
  onDrop: () => void
  onOpenChat: () => void
  profile: string
  revealed: boolean
}) {
  const copy = useI18n().t.direction
  const done = cardIsDone(card)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(card.title)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [reminderOpen, setReminderOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const hasReminder = reminderPending(card, Date.now())
  const row = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (revealed) {
      setDetailsOpen(true)
      row.current?.scrollIntoView?.({ block: 'center' })
    }
  }, [revealed])

  const startEdit = () => {
    setDraft(card.title)
    setEditing(true)
  }

  const commitEdit = () => {
    setEditing(false)
    void renameCard(profile, card, draft)
  }

  const onEditKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      commitEdit()
    } else if (event.key === 'Escape') {
      setEditing(false)
    }
  }

  return (
    <li
      className={cn(
        'group flex flex-col rounded-md px-1 py-1.5 hover:bg-(--chrome-action-hover)',
        dropping && 'shadow-[inset_0_2px_0_0_var(--primary)]'
      )}
      draggable={!done && !editing}
      onDragEnd={onDragEnd}
      onDragOver={event => {
        event.preventDefault()
        onDragOver()
      }}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', card.id)
        onDragStart()
      }}
      onDrop={event => {
        event.preventDefault()
        onDrop()
      }}
      ref={row}
    >
      <div className="flex items-center gap-2">
        <button
          aria-label={done ? copy.markOpen : copy.markDone}
          aria-pressed={done}
          className={cn('shrink-0 hover:text-foreground', done ? 'text-primary' : 'text-(--ui-text-tertiary)')}
          onClick={() => void setCardDone(profile, card, !done)}
          title={done ? copy.markOpen : copy.markDone}
          type="button"
        >
          {done ? <CheckCircle2 className="size-4" /> : <CircleIcon className="size-4" />}
        </button>

        <button
          aria-expanded={detailsOpen}
          aria-label={copy.details}
          className="shrink-0 text-(--ui-text-tertiary) hover:text-foreground"
          onClick={() => setDetailsOpen(open => !open)}
          title={copy.details}
          type="button"
        >
          {detailsOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>

        {editing ? (
          <input
            autoFocus
            className="min-w-0 flex-1 rounded-sm border border-(--ui-stroke-secondary) bg-transparent px-1.5 py-0.5 text-sm outline-none"
            onBlur={commitEdit}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={onEditKey}
            value={draft}
          />
        ) : (
          <span
            className={cn('min-w-0 flex-1 truncate text-sm', done && 'text-(--ui-text-tertiary) line-through')}
            onDoubleClick={startEdit}
            title={copy.editHint}
          >
            {card.title}
          </span>
        )}

        {!done && card.status !== 'todo' && card.status !== 'ready' && (
          <span
            className={cn(
              'shrink-0 text-[0.6875rem]',
              card.status === 'blocked' ? 'text-destructive' : 'text-(--ui-text-tertiary)'
            )}
            title={card.status === 'blocked' ? (card.last_failure_error ?? undefined) : undefined}
          >
            {copy.statuses[card.status] ?? card.status}
          </span>
        )}

        {!done && card.status === 'blocked' && (
          <Button onClick={() => void retryCard(profile, card)} size="xs" variant="text">
            {copy.retry}
          </Button>
        )}

        {!done && (
          <DueChip
            className={cn(!card.due_date && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
            due={card.due_date ?? null}
            onPick={due => void setCardDue(profile, card, due)}
            onRepeat={repeat => void setCardRepeat(profile, card, repeat)}
            repeat={card.repeat}
          />
        )}

        {!done && (
          <OwnerChip
            onToggle={() => void setCardOwner(profile, card, cardOwner(card) === 'me' ? 'agent' : 'me')}
            owner={cardOwner(card)}
          />
        )}

        <Button
          aria-label={card.chat_session_id ? copy.openChat : copy.startChat}
          onClick={onOpenChat}
          size="icon-xs"
          title={card.chat_session_id ? copy.openChat : copy.startChat}
          variant={card.chat_session_id ? 'secondary' : 'ghost'}
        >
          <MessageCircle />
        </Button>

        {!done && (canMoveUp || canMoveDown) && (
          <span className="flex shrink-0 flex-col opacity-0 group-hover:opacity-100">
            <button
              aria-label={copy.moveUp}
              className="text-(--ui-text-tertiary) hover:text-foreground disabled:opacity-30"
              disabled={!canMoveUp}
              onClick={() => void moveCard(profile, card, -1)}
              title={copy.moveUp}
              type="button"
            >
              <ChevronDown className="size-3 rotate-180" />
            </button>
            <button
              aria-label={copy.moveDown}
              className="text-(--ui-text-tertiary) hover:text-foreground disabled:opacity-30"
              disabled={!canMoveDown}
              onClick={() => void moveCard(profile, card, 1)}
              title={copy.moveDown}
              type="button"
            >
              <ChevronDown className="size-3" />
            </button>
          </span>
        )}

        {done && (
          <button
            aria-label={copy.archive}
            className="shrink-0 text-(--ui-text-tertiary) opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
            onClick={() => void archiveCards(profile, [card])}
            title={copy.archive}
            type="button"
          >
            <Archive className="size-3.5" />
          </button>
        )}

        {card.status !== 'running' && <MoveMenu card={card} profile={profile} />}

        {!done && (
          <button
            aria-label={copy.remind}
            className={cn(
              'flex shrink-0 items-center gap-1 text-[0.6875rem] transition-opacity hover:text-foreground',
              hasReminder
                ? 'text-primary'
                : 'text-(--ui-text-tertiary) opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
            )}
            onClick={() => setReminderOpen(open => !open)}
            title={copy.remind}
            type="button"
          >
            <Bell className="size-3.5" />
            {hasReminder && formatReminder(card.reminder_at ?? 0)}
          </button>
        )}

        {confirmingDelete ? (
          <Button
            onBlur={() => setConfirmingDelete(false)}
            onClick={() => void deleteCard(profile, card)}
            size="xs"
            variant="destructive"
          >
            {copy.confirmDelete}
          </Button>
        ) : (
          <button
            aria-label={copy.delete}
            className="shrink-0 text-(--ui-text-tertiary) opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
            onClick={() => setConfirmingDelete(true)}
            title={copy.delete}
            type="button"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>

      {detailsOpen && <CardDetailsPanel card={card} profile={profile} />}

      {reminderOpen && <ReminderForm card={card} onClose={() => setReminderOpen(false)} profile={profile} />}
    </li>
  )
}

const reminderFormat = localeDateFormat({
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  month: 'short'
})

const formatReminder = (epochSeconds: number) => reminderFormat().format(new Date(epochSeconds * 1000))

function ReminderForm({ card, onClose, profile }: { card: DirectionCard; onClose: () => void; profile: string }) {
  const copy = useI18n().t.direction
  const existing = reminderPending(card, Date.now())
  const [when, setWhen] = useState(() => defaultReminderLocal(new Date()))
  const [deliver, setDeliver] = useState('local')
  const [targets, setTargets] = useState<DeliveryTarget[]>([])

  useEffect(() => {
    let live = true

    loadDeliveryTargets()
      .then(list => {
        if (!live) {
          return
        }

        setTargets(list)
        // Prefer a messaging platform that is ready to receive; else stay local.
        const ready = list.find(target => target.id !== 'local' && target.home_target_set)

        if (ready) {
          setDeliver(ready.id)
        }
      })
      .catch(() => undefined)

    return () => {
      live = false
    }
  }, [])

  const whenMs = parseReminderLocal(when, Date.now())

  const submit = (event: FormEvent) => {
    event.preventDefault()

    if (whenMs !== null) {
      void setCardReminder(profile, card, whenMs, deliver)
      onClose()
    }
  }

  return (
    <form className="mt-2 flex flex-col gap-2 pl-6 text-xs" onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <span className="text-(--ui-text-secondary)">{copy.reminderWhen}</span>
          <input
            className="rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 outline-none focus:border-(--ui-stroke-secondary)"
            onChange={event => setWhen(event.target.value)}
            type="datetime-local"
            value={when}
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-(--ui-text-secondary)">{copy.reminderDeliver}</span>
          <select
            className="rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 outline-none focus:border-(--ui-stroke-secondary)"
            onChange={event => setDeliver(event.target.value)}
            value={deliver}
          >
            {(targets.length ? targets : [{ home_target_set: true, id: 'local', name: 'local' }]).map(target => (
              <option disabled={!target.home_target_set} key={target.id} value={target.id}>
                {target.name}
                {target.home_target_set ? '' : ` — ${copy.reminderNeedsHome}`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {whenMs === null && <p className="text-destructive">{copy.reminderPast}</p>}
      <p className="text-(--ui-text-tertiary)">{copy.reminderNote}</p>

      <div className="flex items-center gap-2">
        <Button disabled={whenMs === null} size="xs" type="submit" variant="secondary">
          {copy.reminderSet}
        </Button>
        {existing && (
          <Button
            onClick={() => {
              void clearCardReminder(profile, card)
              onClose()
            }}
            size="xs"
            type="button"
            variant="text"
          >
            {copy.reminderRemove}
          </Button>
        )}
      </div>
    </form>
  )
}

const commentTime = localeDateFormat({
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  month: 'short'
})

/** Description, what the agent handed back, and the comment thread of one card. */
function CardDetailsPanel({ card, profile }: { card: DirectionCard; profile: string }) {
  const copy = useI18n().t.direction
  const [body, setBody] = useState(card.body ?? '')
  const [details, setDetails] = useState<CardDetails | null>(null)
  const [comment, setComment] = useState('')
  const [fileError, setFileError] = useState<null | string>(null)
  const letter = mailLink(body)

  const reload = () =>
    loadCardDetails(profile, card.id).then(setDetails, () =>
      setDetails({ attachments: [], comments: [], failure: null, outcome: null })
    )

  useEffect(() => {
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id])

  const attach = () => {
    setFileError(null)
    attachFilesToCard(profile, card.id).then(reload, (err: unknown) =>
      setFileError(err instanceof Error ? err.message : String(err))
    )
  }

  const openAttachment = async (file: CardAttachment) => {
    // Opens in the app's preview pane. Local files only: the stored path is
    // on the machine the backend runs on.
    const target = await normalizeOrLocalPreviewTarget(file.stored_path).catch(() => null)

    if (target) {
      setPreviewTarget(target)
    }
  }

  const send = (event: FormEvent) => {
    event.preventDefault()
    const text = comment.trim()

    if (!text) {
      return
    }

    setComment('')
    void addCardComment(profile, card.id, text).then(reload, reload)
  }

  return (
    <div className="mt-2 flex flex-col gap-3 pl-12 text-xs">
      <textarea
        className="min-h-16 w-full resize-y rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1.5 text-sm outline-none focus:border-(--ui-stroke-secondary)"
        onBlur={() => void setCardBody(profile, card, body)}
        onChange={event => setBody(event.target.value)}
        placeholder={copy.descriptionPlaceholder}
        value={body}
      />

      {letter && (
        <Button className="self-start" onClick={() => openExternalLink(letter)} size="xs" variant="secondary">
          <Codicon name="mail" size="0.875rem" />
          {copy.openLetter}
        </Button>
      )}

      {details?.failure && card.status === 'blocked' && (
        <div className="flex flex-col gap-1">
          <span className="font-semibold text-destructive">{copy.whyStuck}</span>
          <p className="max-h-32 overflow-y-auto rounded-md bg-destructive/10 px-2 py-1.5 text-sm whitespace-pre-wrap">
            {details.failure}
          </p>
        </div>
      )}

      {details?.outcome && (
        <div className="flex flex-col gap-1">
          <span className="font-semibold text-(--ui-text-secondary)">{copy.agentResult}</span>
          <p className="max-h-48 overflow-y-auto rounded-md bg-(--ui-bg-quaternary) px-2 py-1.5 text-sm whitespace-pre-wrap">
            {details.outcome}
          </p>
        </div>
      )}

      {(details?.attachments.length ?? 0) > 0 && (
        <ul className="flex flex-col gap-1">
          {details?.attachments.map((file: CardAttachment) => (
            <li className="group/file flex items-center gap-2" key={file.id}>
              <button
                className="min-w-0 truncate text-left text-sm underline-offset-4 hover:underline"
                onClick={() => void openAttachment(file)}
                title={copy.openFile}
                type="button"
              >
                {file.filename}
              </button>
              <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{formatBytes(file.size)}</span>
              <button
                aria-label={copy.removeFile}
                className="shrink-0 text-(--ui-text-tertiary) opacity-0 group-hover/file:opacity-100 hover:text-destructive"
                onClick={() => void deleteCardAttachment(profile, file.id).then(reload, reload)}
                title={copy.removeFile}
                type="button"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {fileError && <p className="text-destructive">{fileError}</p>}

      {(details?.comments.length ?? 0) > 0 && (
        <ul className="flex flex-col gap-1.5">
          {details?.comments.map((entry: CardComment) => (
            <CommentItem entry={entry} key={entry.id} onChanged={reload} profile={profile} />
          ))}
        </ul>
      )}

      <form className="flex items-center gap-2" onSubmit={send}>
        <input
          className="min-w-0 flex-1 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 text-sm outline-none focus:border-(--ui-stroke-secondary)"
          onChange={event => setComment(event.target.value)}
          placeholder={copy.commentPlaceholder}
          value={comment}
        />
        <Button disabled={!comment.trim()} size="xs" type="submit" variant="secondary">
          {copy.comment}
        </Button>
        <Button onClick={attach} size="xs" type="button" variant="ghost">
          {copy.attachFile}
        </Button>
      </form>
    </div>
  )
}

/** One comment with inline edit and delete (hover). */
function CommentItem({ entry, onChanged, profile }: { entry: CardComment; onChanged: () => void; profile: string }) {
  const t = useI18n().t
  const copy = t.direction
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(entry.body)

  const save = () => {
    const text = draft.trim()

    setEditing(false)

    if (text && text !== entry.body) {
      void editCardComment(profile, entry.id, text).then(onChanged, onChanged)
    }
  }

  return (
    <li className="group/comment flex flex-col">
      <span className="flex items-center gap-2 text-[0.6875rem] text-(--ui-text-tertiary)">
        <span>
          {entry.author} · {commentTime().format(new Date(entry.created_at * 1000))}
        </span>
        {!editing && (
          <span className="flex gap-1.5 opacity-0 group-hover/comment:opacity-100">
            <button
              aria-label={copy.editComment}
              className="hover:text-foreground"
              onClick={() => {
                setDraft(entry.body)
                setEditing(true)
              }}
              title={copy.editComment}
              type="button"
            >
              <Pencil className="size-3" />
            </button>
            <button
              aria-label={copy.deleteComment}
              className="hover:text-destructive"
              onClick={() => void deleteCardComment(profile, entry.id).then(onChanged, onChanged)}
              title={copy.deleteComment}
              type="button"
            >
              <Trash2 className="size-3" />
            </button>
          </span>
        )}
      </span>

      {editing ? (
        <div className="flex flex-col gap-1">
          <textarea
            autoFocus
            className="min-h-12 w-full resize-y rounded-md border border-(--ui-stroke-secondary) bg-transparent px-2 py-1 text-sm outline-none"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                setEditing(false)
              } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                save()
              }
            }}
            value={draft}
          />
          <span className="flex gap-2">
            <Button onClick={save} size="xs" type="button" variant="secondary">
              {t.common.save}
            </Button>
            <Button onClick={() => setEditing(false)} size="xs" type="button" variant="text">
              {t.common.cancel}
            </Button>
          </span>
        </div>
      ) : (
        <span className="text-sm whitespace-pre-wrap">{entry.body}</span>
      )}
    </li>
  )
}

/** "Move to direction…": pick another profile; the card goes to its board. */
function MoveMenu({ card, profile }: { card: DirectionCard; profile: string }) {
  const copy = useI18n().t.direction
  const profiles = useStore($profiles)
  const others = profiles.map(p => p.name).filter(name => directionBoardSlug(name) !== directionBoardSlug(profile))

  return (
    <DropdownMenu onOpenChange={open => open && void refreshActiveProfile()}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={copy.moveToDirection}
          className="shrink-0 text-(--ui-text-tertiary) opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100"
          title={copy.moveToDirection}
          type="button"
        >
          <ArrowUpRight className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuLabel className="text-xs">{copy.moveToDirection}</DropdownMenuLabel>
        {others.length === 0 && (
          <div className="px-2.5 py-1 text-xs text-(--ui-text-tertiary)">{copy.noOtherDirections}</div>
        )}
        {others.map(name => (
          <DropdownMenuItem
            className="text-xs"
            key={name}
            onSelect={() => void moveCardToDirection(profile, card, name)}
          >
            {name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
