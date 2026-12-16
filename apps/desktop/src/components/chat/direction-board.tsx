import { useStore } from '@nanostores/react'
import { type FormEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { sessionRoute } from '@/app/routes'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { type CardOwner, cardOwner, type DirectionCard } from '@/lib/direction-cards'
import { CheckCircle2, CircleIcon, MessageCircle, Plus } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { setComposerDraft } from '@/store/composer'
import { $direction, beginCardChat, completeCard, createCard, loadDirection, setCardOwner } from '@/store/direction'
import { $activeGatewayProfile, $newChatProfile, normalizeProfileKey } from '@/store/profile'

import { Intro, type IntroProps } from './intro'

/**
 * The new-chat start screen: the cards of the current direction (profile).
 * Each card is for the user ("Me") or the agent and has exactly one chat.
 * Falls back to the plain intro whenever the board can't be reached, so a
 * backend without the kanban plugin never ends up with an empty screen.
 */
export function DirectionBoard({ intro }: { intro?: IntroProps }) {
  const { t } = useI18n()
  const copy = t.direction
  const navigate = useNavigate()
  const newChatProfile = useStore($newChatProfile)
  const gatewayProfile = useStore($activeGatewayProfile)
  const state = useStore($direction)
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState<CardOwner>('me')

  useEffect(() => {
    void loadDirection(profile)
  }, [profile])

  if (state.status === 'error' && state.profile === profile) {
    return (
      <div className="flex flex-col items-center gap-3">
        <Intro {...intro} />
        <p className="text-xs text-(--ui-text-secondary)">
          {copy.loadFailed}{' '}
          <Button onClick={() => void loadDirection(profile)} size="xs" variant="text">
            {copy.retry}
          </Button>
        </p>
      </div>
    )
  }

  const cards = state.profile === profile ? state.cards : []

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
    setComposerDraft(beginCardChat(profile, card))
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

      {state.status === 'ready' && cards.length === 0 && (
        <p className="py-6 text-center text-sm text-(--ui-text-secondary)">{copy.empty}</p>
      )}

      <ul className="flex flex-col">
        {cards.map(card => (
          <li
            className="group flex items-center gap-2 rounded-md px-1 py-1.5 hover:bg-(--chrome-action-hover)"
            key={card.id}
          >
            <button
              aria-label={copy.markDone}
              className="shrink-0 text-(--ui-text-tertiary) hover:text-foreground"
              onClick={() => void completeCard(profile, card)}
              title={copy.markDone}
              type="button"
            >
              <CircleIcon className="size-4 group-hover:hidden" />
              <CheckCircle2 className="hidden size-4 group-hover:block" />
            </button>
            <span className="min-w-0 flex-1 truncate text-sm">{card.title}</span>
            {card.status !== 'todo' && (
              <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{card.status}</span>
            )}
            <OwnerChip
              onToggle={() => void setCardOwner(profile, card, cardOwner(card) === 'me' ? 'agent' : 'me')}
              owner={cardOwner(card)}
            />
            <Button
              aria-label={card.chat_session_id ? copy.openChat : copy.startChat}
              onClick={() => openChat(card)}
              size="xs"
              variant={card.chat_session_id ? 'secondary' : 'ghost'}
            >
              <MessageCircle />
              {card.chat_session_id ? copy.openChat : copy.startChat}
            </Button>
          </li>
        ))}
      </ul>
    </div>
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
