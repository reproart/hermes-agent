import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import type { SkillInfo } from '@/types/hermes'

interface ToggleAllProps extends Omit<React.ComponentProps<'div'>, 'onToggle'> {
  disabled: boolean
  label: string
  onToggle: (skills: SkillInfo[], enabled: boolean) => void
  skills: SkillInfo[]
}

/** One switch for a whole list: on while anything in it is on. */
export function ToggleAll({ children, className, disabled, label, onToggle, skills, ...props }: ToggleAllProps) {
  const { t } = useI18n()
  const anyEnabled = skills.some(skill => skill.enabled)

  return (
    <div className={cn('flex items-center justify-between gap-3', className)} {...props}>
      {children}
      <Switch
        aria-label={t.skills.toggleAllSkills(label)}
        checked={anyEnabled}
        disabled={disabled}
        onCheckedChange={enabled => onToggle(skills, enabled)}
        title={t.skills.toggleAllSkills(label)}
      />
    </div>
  )
}
