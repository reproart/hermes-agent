import { useStore } from '@nanostores/react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'

import { DueChip } from '@/components/chat/due-chip'
import { OwnerChip } from '@/components/chat/owner-chip'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { getProfiles } from '@/hermes'
import { useI18n } from '@/i18n'
import { type CardOwner, directionBoardSlug } from '@/lib/direction-cards'
import { formatCombo } from '@/lib/keybinds/combo'
import { $notesDirs } from '@/store/direction-notes'
import { $activeGatewayProfile } from '@/store/profile'
import {
  $captureDirection,
  $captureMode,
  $captureText,
  capture,
  CAPTURE_MODES,
  setCaptureDirection,
  setCaptureMode
} from '@/store/quick-capture'

/** How long "Saved" stays before the window goes away. */
const SAVED_MS = 700

const hide = () => window.hermesDesktop.quickCapture?.hide()

/** One thought, one Enter: a card, a note or a question. The text survives hiding the window. */
export function QuickCapture() {
  const { t } = useI18n()
  const copy = t.quickCapture
  const text = useStore($captureText)
  const mode = useStore($captureMode)
  const chosen = useStore($captureDirection)
  const fallback = directionBoardSlug(useStore($activeGatewayProfile))
  const notesDirs = useStore($notesDirs)
  const input = useRef<HTMLTextAreaElement>(null)
  const [names, setNames] = useState<string[]>([])
  const [owner, setOwner] = useState<CardOwner>('me')
  const [due, setDue] = useState<null | string>(null)
  const [status, setStatus] = useState<'busy' | 'idle' | 'saved'>('idle')
  const [error, setError] = useState<null | string>(null)

  useEffect(() => {
    input.current?.focus()

    getProfiles()
      .then(({ profiles }) => setNames(profiles.map(profile => directionBoardSlug(profile.name))))
      .catch(() => undefined) // Only the list is missing; the current direction still works.
  }, [])

  const directions = useMemo(() => [...new Set([fallback, ...names])], [fallback, names])
  // A direction deleted since it was last used must not swallow the thought.
  const direction = chosen && (names.length === 0 || names.includes(chosen)) ? chosen : fallback
  const noFolder = mode === 'note' && !notesDirs[direction]
  const canSave = Boolean(text.trim()) && status === 'idle' && !noFolder

  const save = async () => {
    if (!canSave) {
      return
    }

    setStatus('busy')
    setError(null)

    try {
      await capture({ direction, due, mode, owner, text })
      $captureText.set('')
      setDue(null)
      setOwner('me')

      if (mode === 'ask') {
        setStatus('idle')
        hide()

        return
      }

      setStatus('saved')
      window.setTimeout(() => {
        hide()
        setStatus('idle')
      }, SAVED_MS)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setStatus('idle')
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) {
      return
    }

    // An open menu (the due date) takes Escape first.
    if (event.key === 'Escape' && !event.defaultPrevented) {
      hide()

      return
    }

    const picked = (event.metaKey || event.ctrlKey) && CAPTURE_MODES[Number(event.key) - 1]

    if (picked) {
      event.preventDefault()
      setCaptureMode(picked)
    }
  }

  const onInputKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void save()
    }
  }

  return (
    <form
      className="flex h-screen flex-col gap-2 border border-(--ui-stroke-secondary) bg-background p-3 text-foreground [-webkit-app-region:drag]"
      onKeyDown={onKeyDown}
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="[-webkit-app-region:no-drag]">
          <SegmentedControl
            onChange={next => {
              setCaptureMode(next)
              input.current?.focus()
            }}
            options={CAPTURE_MODES.map(id => ({ id, label: copy.modes[id] }))}
            value={mode}
          />
        </div>
        <span className="text-[0.6875rem] text-(--ui-text-tertiary)">
          {copy.switchHint(`${formatCombo('mod+1')}–${CAPTURE_MODES.length}`)}
        </span>
      </div>

      <textarea
        aria-label={copy.placeholders[mode]}
        className="min-h-0 flex-1 resize-none bg-transparent px-1 py-1 text-sm outline-none [-webkit-app-region:no-drag] placeholder:text-(--ui-text-tertiary)"
        onChange={event => $captureText.set(event.target.value)}
        onKeyDown={onInputKeyDown}
        placeholder={copy.placeholders[mode]}
        ref={input}
        value={text}
      />

      {noFolder && <p className="px-1 text-xs text-(--ui-text-secondary)">{copy.noNotesFolder(direction)}</p>}
      {error && (
        <p className="line-clamp-2 px-1 text-xs text-destructive" role="alert">
          {copy.failed} {error}
        </p>
      )}

      <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
        {mode === 'card' && (
          <>
            <OwnerChip onToggle={() => setOwner(owner === 'me' ? 'agent' : 'me')} owner={owner} />
            <DueChip due={due} onPick={setDue} />
          </>
        )}
        {directions.length > 1 && (
          <select
            aria-label={t.direction.cardDirection}
            className="min-w-0 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 text-xs outline-none focus:border-(--ui-stroke-secondary)"
            onChange={event => setCaptureDirection(event.target.value)}
            value={direction}
          >
            {directions.map(name => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}
        <span className="flex-1" />
        <Button disabled={!canSave} size="xs" type="submit">
          {status === 'saved' ? copy.saved[mode] : copy.submit[mode]}
        </Button>
      </div>
    </form>
  )
}
