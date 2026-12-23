import { useStore } from '@nanostores/react'
import { useCallback, useState } from 'react'

import { TooltipIconButton } from '@/components/assistant-ui/tooltip-icon-button'
import { Codicon } from '@/components/ui/codicon'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { modelAuthor } from '@/lib/note-authors'
import { saveAnswerToNotes } from '@/store/direction-notes'
import { notify, notifyError } from '@/store/notifications'
import { $activeGatewayProfile, normalizeProfileKey } from '@/store/profile'
import { $currentModel } from '@/store/session'

/**
 * One-click "save this answer as a Markdown note": the text goes into the notes folder of this
 * chat's direction under a Latin file name made from its first heading or line. A toast names the
 * file and offers to show it in Finder.
 */
export function SaveToNotesButton({ getMessageText }: { getMessageText: () => string }) {
  const { t } = useI18n()
  const copy = t.assistant.thread
  const chooseTitle = t.directionNotes.chooseTitle
  const profile = normalizeProfileKey(useStore($activeGatewayProfile))
  const [state, setState] = useState<'busy' | 'idle' | 'saved'>('idle')

  const save = useCallback(async () => {
    const text = getMessageText()

    if (!text.trim() || state === 'busy') {
      return
    }

    setState('busy')

    try {
      const saved = await saveAnswerToNotes(profile, text, chooseTitle, modelAuthor($currentModel.get()))

      if (saved) {
        triggerHaptic('success')
        notify({
          action: { label: copy.revealNote, onClick: () => void window.hermesDesktop.notes.reveal(saved.path) },
          durationMs: 6_000,
          kind: 'success',
          message: saved.name,
          title: copy.savedToNotes
        })
        setState('saved')
        window.setTimeout(() => setState('idle'), 1_800)

        return
      }
    } catch (error) {
      notifyError(error, copy.saveToNotesFailed)
    }

    setState('idle')
  }, [chooseTitle, copy.revealNote, copy.saveToNotesFailed, copy.savedToNotes, getMessageText, profile, state])

  return (
    <TooltipIconButton disabled={state === 'busy'} onClick={() => void save()} tooltip={copy.saveToNotes}>
      <Codicon name={state === 'saved' ? 'check' : 'markdown'} />
    </TooltipIconButton>
  )
}
