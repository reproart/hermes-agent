import { useStore } from '@nanostores/react'
import { type FormEvent, type KeyboardEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { requestComposerFocus, requestComposerInsert } from '@/app/chat/composer/focus'
import { sessionRoute } from '@/app/routes'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { cardIsDone, type CardOwner, cardOwner, type DirectionCard } from '@/lib/direction-cards'
import { CheckCircle2, CircleIcon, MessageCircle, Plus, Trash2 } from '@/lib/icons'
import { cn } from '@/lib/utils'
import {
  $direction,
  $showCompleted,
  beginCardChat,
  createCard,
  deleteCard,
  loadDirection,
  renameCard,
  setCardDone,
  setCardOwner,
  setShowCompleted
} from '@/store/direction'
import { $activeGatewayProfile, $newChatProfile, normalizeProfileKey } from '@/store/profile'

import { Intro, type IntroProps } from './intro'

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
  const newChatProfile = useStore($newChatProfile)
  const gatewayProfile = useStore($activeGatewayProfile)
  const state = useStore($direction)
  const showCompleted = useStore($showCompleted)
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState<CardOwner>('me')

  useEffect(() => {
    void loadDirection(profile)
  }, [profile])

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
  const visible = showCompleted ? cards : cards.filter(card => !cardIsDone(card))
  const doneCount = cards.filter(cardIsDone).length

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const text = title

    setTitle('')
    void createCard(profile, text, owner)
  }

  const openChat = (card: DirectionCard) => {
    if (card.chat_session_id) {
      navigate(sessionRoute(card.chat_session_id))

      return
    }

    // First time: new chat in this direction's profile, started from the card.
    // The composer is prefilled (not auto-sent) so the user can adjust it; the
    // session is bound to the card when it is created.
    $newChatProfile.set(profile)
    requestComposerInsert(beginCardChat(profile, card), { mode: 'block' })
    requestComposerFocus()
  }

  return (
    <div className="flex w-full max-w-xl flex-col gap-3 px-4">
      <h2 className="text-sm font-semibold tracking-wide text-(--ui-text-secondary) uppercase">{profile}</h2>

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
          <CardRow card={card} key={card.id} onOpenChat={() => openChat(card)} profile={profile} />
        ))}
      </ul>

      {doneCount > 0 && (
        <Button className="self-start" onClick={() => setShowCompleted(!showCompleted)} size="xs" variant="text">
          {showCompleted ? copy.hideCompleted(doneCount) : copy.showCompleted(doneCount)}
        </Button>
      )}
    </div>
  )
}

function CardRow({ card, onOpenChat, profile }: { card: DirectionCard; onOpenChat: () => void; profile: string }) {
  const copy = useI18n().t.direction
  const done = cardIsDone(card)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(card.title)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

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
    <li className="group flex items-center gap-2 rounded-md px-1 py-1.5 hover:bg-(--chrome-action-hover)">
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

      {!done && card.status !== 'todo' && (
        <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{card.status}</span>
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
        size="xs"
        variant={card.chat_session_id ? 'secondary' : 'ghost'}
      >
        <MessageCircle />
        {card.chat_session_id ? copy.openChat : copy.startChat}
      </Button>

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
    </li>
  )
}

function OwnerChip({ onToggle, owner }: { onToggle: () => void; owner: CardOwner }) {
  const copy = useI18n().t.direction

  return (
    <button
      aria-label={owner === 'me' ? copy.ownerMe : copy.ownerAgent}
      className={cn(
        'shrink-0 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium transition-colors',
        owner === 'agent'
          ? 'bg-primary/15 text-primary hover:bg-primary/25'
          : 'bg-(--ui-bg-quaternary) text-(--ui-text-secondary) hover:bg-(--chrome-action-hover)'
      )}
      onClick={onToggle}
      title={owner === 'me' ? copy.ownerMe : copy.ownerAgent}
      type="button"
    >
      {owner === 'me' ? copy.me : copy.agent}
    </button>
  )
}
