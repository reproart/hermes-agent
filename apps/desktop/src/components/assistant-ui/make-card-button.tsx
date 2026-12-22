import { TooltipIconButton } from '@/components/assistant-ui/tooltip-icon-button'
import { Codicon } from '@/components/ui/codicon'
import { useI18n } from '@/i18n'
import { answerCardDraft } from '@/lib/card-drafts'
import { beginNewCard } from '@/store/new-card'
import { $activeGatewayProfile, normalizeProfileKey } from '@/store/profile'

/** "Make a card" under an answer: a card of this chat's direction, filled in from the answer. */
export function MakeCardButton({ getMessageText }: { getMessageText: () => string }) {
  const copy = useI18n().t.direction

  const begin = () => {
    const text = getMessageText()

    if (text.trim()) {
      beginNewCard(normalizeProfileKey($activeGatewayProfile.get()), answerCardDraft(text))
    }
  }

  return (
    <TooltipIconButton onClick={begin} tooltip={copy.makeCard}>
      <Codicon name="checklist" />
    </TooltipIconButton>
  )
}
