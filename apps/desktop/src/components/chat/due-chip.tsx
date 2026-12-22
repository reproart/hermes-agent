import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useI18n } from '@/i18n'
import { addDays, dueState, formatDue, isDueDate, localDate, nextMonday } from '@/lib/due-dates'
import { REPEAT_RULES, type RepeatRule } from '@/lib/repeat'
import { cn } from '@/lib/utils'

interface DueChipProps extends React.ComponentProps<'button'> {
  /** 'YYYY-MM-DD', or null when there is no deadline. */
  due: null | string
  onPick: (due: null | string) => void
  /** Offers to repeat the card; without it only the date is shown. */
  onRepeat?: (repeat: null | RepeatRule) => void
  repeat?: null | RepeatRule
}

/** A card's deadline: shows it (red once overdue) and opens a small picker. */
export function DueChip({ className, due, onPick, onRepeat, repeat = null, ...props }: DueChipProps) {
  const copy = useI18n().t.direction
  const [open, setOpen] = useState(false)
  const today = localDate(new Date())
  const state = due ? dueState(due, today) : null

  const pick = (value: null | string) => {
    setOpen(false)

    if (value !== due) {
      onPick(value)
    }
  }

  const presets = [
    { due: today, label: copy.dueToday },
    { due: addDays(today, 1), label: copy.dueTomorrow },
    { due: nextMonday(today), label: copy.dueNextWeek }
  ]

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={due ? `${copy.due}: ${due}` : copy.due}
          className={cn(
            'flex shrink-0 items-center gap-1 text-[0.6875rem] text-(--ui-text-tertiary) transition-opacity hover:text-foreground',
            state === 'overdue' && 'text-destructive',
            state === 'today' && 'text-primary',
            className
          )}
          title={repeat ? `${copy.due} · ${copy.repeats[repeat]}` : copy.due}
          type="button"
          {...props}
        >
          <Codicon name={repeat ? 'sync' : 'calendar'} size="0.875rem" />
          {due && (state === 'today' ? copy.dueToday : formatDue(due, today))}
        </button>
      </PopoverTrigger>
      {/* Above dialogs and full-page overlays: the chip is used inside both. */}
      <PopoverContent align="end" className="z-[140] flex w-56 flex-col gap-2">
        <div className="flex flex-wrap gap-1">
          {presets.map(preset => (
            <Button key={preset.label} onClick={() => pick(preset.due)} size="xs" type="button" variant="secondary">
              {preset.label}
            </Button>
          ))}
        </div>
        <input
          aria-label={copy.due}
          className="rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 text-xs outline-none focus:border-(--ui-stroke-secondary)"
          defaultValue={due ?? ''}
          onChange={event => isDueDate(event.target.value) && event.target.value !== due && onPick(event.target.value)}
          type="date"
        />
        {onRepeat && (
          <label className="flex items-center gap-2 text-xs text-(--ui-text-secondary)">
            {copy.repeat}
            <select
              className="min-w-0 flex-1 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 text-foreground outline-none focus:border-(--ui-stroke-secondary)"
              onChange={event => onRepeat((event.target.value || null) as null | RepeatRule)}
              value={repeat ?? ''}
            >
              <option value="">{copy.repeatNever}</option>
              {REPEAT_RULES.map(rule => (
                <option key={rule} value={rule}>
                  {copy.repeats[rule]}
                </option>
              ))}
            </select>
          </label>
        )}
        {due && (
          <Button className="self-start" onClick={() => pick(null)} size="xs" type="button" variant="text">
            {copy.dueRemove}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
