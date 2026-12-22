import { useStore } from '@nanostores/react'
import { type FormEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { NEW_CHAT_ROUTE } from '@/app/routes'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { type CardOwner, directionBoardSlug } from '@/lib/direction-cards'
import { localDate } from '@/lib/due-dates'
import type { RepeatRule } from '@/lib/repeat'
import { addCard } from '@/store/direction'
import { $newCard, closeNewCard } from '@/store/new-card'
import { notify } from '@/store/notifications'
import { $newChatProfile, $profiles } from '@/store/profile'

import { DueChip } from './due-chip'
import { OwnerChip } from './owner-chip'

/** Turns an answer, a feed item or a note into a card: everything is filled in, Enter creates it. */
export function NewCardDialog() {
  const { t } = useI18n()
  const copy = t.direction
  const draft = useStore($newCard)
  const profiles = useStore($profiles)
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [owner, setOwner] = useState<CardOwner>('me')
  const [due, setDue] = useState<null | string>(null)
  const [repeat, setRepeat] = useState<null | RepeatRule>(null)
  const [profile, setProfile] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<null | string>(null)

  useEffect(() => {
    if (draft) {
      setTitle(draft.title)
      setBody(draft.body)
      setOwner('me')
      setDue(draft.due ?? null)
      setRepeat(null)
      setProfile(directionBoardSlug(draft.profile))
      setBusy(false)
      setError(null)
    }
  }, [draft])

  const directions = [...new Set([profile, ...profiles.map(p => directionBoardSlug(p.name))])].filter(Boolean)

  const save = async () => {
    if (!title.trim() || busy) {
      return
    }

    setBusy(true)
    setError(null)

    try {
      await addCard(profile, { body, due, owner, repeat, title })
      closeNewCard()
      notify({
        action: {
          label: copy.openBoard,
          onClick: () => {
            $newChatProfile.set(profile)
            navigate(NEW_CHAT_ROUTE)
          }
        },
        durationMs: 6_000,
        kind: 'success',
        message: title.trim(),
        title: copy.cardCreated
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save()
  }

  return (
    <Dialog onOpenChange={open => !open && !busy && closeNewCard()} open={draft !== null}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{copy.newCard}</DialogTitle>
          <DialogDescription>{owner === 'agent' ? copy.newCardAgentHint : copy.newCardHint}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <Input
            aria-label={copy.cardTitle}
            autoFocus
            onChange={event => setTitle(event.target.value)}
            onFocus={event => event.target.select()}
            placeholder={copy.cardTitle}
            value={title}
          />
          <Textarea
            aria-label={copy.details}
            className="max-h-72 min-h-32"
            onChange={event => setBody(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                void save()
              }
            }}
            placeholder={copy.descriptionPlaceholder}
            value={body}
          />
          <div className="flex items-center gap-2">
            <OwnerChip onToggle={() => setOwner(owner === 'me' ? 'agent' : 'me')} owner={owner} />
            <DueChip
              due={due}
              onPick={next => {
                setDue(next)
                setRepeat(next ? repeat : null)
              }}
              onRepeat={next => {
                setRepeat(next)
                setDue(due ?? (next ? localDate(new Date()) : null))
              }}
              repeat={repeat}
            />
            {directions.length > 1 && (
              <select
                aria-label={copy.cardDirection}
                className="min-w-0 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 text-xs outline-none focus:border-(--ui-stroke-secondary)"
                onChange={event => setProfile(event.target.value)}
                value={profile}
              >
                {directions.map(name => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {error && (
            <p className="text-xs text-destructive">
              {copy.actionFailed} {error}
            </p>
          )}
          <DialogFooter>
            <Button disabled={busy} onClick={closeNewCard} type="button" variant="ghost">
              {t.common.cancel}
            </Button>
            <Button disabled={busy || !title.trim()} type="submit">
              {copy.createCard}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
