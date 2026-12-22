import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'

import { requestComposerFocus, requestComposerInsert } from '@/app/chat/composer/focus'
import { directionBoardSlug } from '@/lib/direction-cards'
import { $direction, loadDirection } from '@/store/direction'
import { $notes, directionNotesDir, loadNotes } from '@/store/direction-notes'
import { $overview, loadOverview } from '@/store/directions-overview'
import {
  $activeGatewayProfile,
  ensureGatewayProfile,
  newSessionInProfile,
  normalizeProfileKey
} from '@/store/profile'
import { type Captured, onCaptured } from '@/store/quick-capture'
import { $busy } from '@/store/session'

/** Show what the capture window saved, wherever it is on screen now. */
function refreshCaptured({ direction, kind }: Captured) {
  if (kind === 'note') {
    if ($notes.get().dir && $notes.get().dir === directionNotesDir(direction)) {
      void loadNotes(direction)
    }

    return
  }

  const { profile } = $direction.get()

  if (profile && directionBoardSlug(profile) === direction) {
    void loadDirection(profile)
  }

  if ($overview.get().status !== 'idle') {
    void loadOverview()
  }
}

interface QuickCaptureOptions {
  activeSessionId: null | string
  freshDraftReady: boolean
  gatewayOpen: boolean
  submitText: (text: string, options: { attachments: [] }) => Promise<boolean>
}

/** The main window's half of quick capture: it sends the questions and refreshes what was saved. */
export function useQuickCapture({ activeSessionId, freshDraftReady, gatewayOpen, submitText }: QuickCaptureOptions) {
  const [question, setQuestion] = useState<null | { profile: string; text: string }>(null)
  const sending = useRef<null | typeof question>(null)
  const busy = useStore($busy)
  const profile = normalizeProfileKey(useStore($activeGatewayProfile))

  useEffect(() => onCaptured(refreshCaptured), [])

  useEffect(
    () =>
      window.hermesDesktop?.quickCapture?.onAsk(asked => {
        const next = { profile: normalizeProfileKey(asked.profile), text: asked.text }

        setQuestion(next)
        newSessionInProfile(next.profile)
        ensureGatewayProfile(next.profile).catch(() => {
          // That profile's backend did not start: leave the question where it can be sent by hand.
          setQuestion(current => (current === next ? null : current))
          requestComposerInsert(next.text, { target: 'main' })
        })
      }),
    []
  )

  // Wait for an empty new chat on the right profile, then send once.
  useEffect(() => {
    if (
      !question ||
      sending.current === question ||
      !gatewayOpen ||
      !freshDraftReady ||
      activeSessionId ||
      busy ||
      profile !== question.profile
    ) {
      return
    }

    sending.current = question
    void submitText(question.text, { attachments: [] })
      .catch(() => false)
      .then(sent => {
        if (!sent) {
          requestComposerInsert(question.text, { target: 'main' })
          requestComposerFocus('main')
        }

        setQuestion(current => (current === question ? null : current))
      })
  }, [activeSessionId, busy, freshDraftReady, gatewayOpen, profile, question, submitText])
}
