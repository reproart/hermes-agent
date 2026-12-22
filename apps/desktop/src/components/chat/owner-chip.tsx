import { useI18n } from '@/i18n'
import type { CardOwner } from '@/lib/direction-cards'
import { cn } from '@/lib/utils'

/** Who a card is for; a click hands it over. */
export function OwnerChip({ onToggle, owner }: { onToggle: () => void; owner: CardOwner }) {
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
