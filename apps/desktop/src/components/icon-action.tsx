import { TooltipIconButton } from '@/components/assistant-ui/tooltip-icon-button'
import { Codicon } from '@/components/ui/codicon'
import { cn } from '@/lib/utils'

interface IconActionProps {
  className?: string
  disabled?: boolean
  icon: string
  /** Shown at once on hover, and read out: an icon alone does not name itself. */
  label: string
  onClick: () => void
}

/**
 * An action on the text beside it, as an icon: among words a picture is found at a glance. The same action has the same
 * icon everywhere (`book` read, `markdown` to the notes, `checklist` to a card); one without a clear picture stays a word.
 */
export function IconAction({ className, disabled, icon, label, onClick }: IconActionProps) {
  return (
    <TooltipIconButton
      className={cn('text-(--ui-text-secondary) hover:text-foreground', className)}
      disabled={disabled}
      onClick={onClick}
      tooltip={label}
      type="button"
    >
      <Codicon name={icon} size="1rem" />
    </TooltipIconButton>
  )
}
