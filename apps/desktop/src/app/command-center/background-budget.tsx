import { type FormEvent, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setBackgroundBudget } from '@/hermes'
import { useI18n } from '@/i18n'
import { formatCost } from '@/lib/format-cost'
import { cn } from '@/lib/utils'
import { notifyError } from '@/store/notifications'
import type { BackgroundBudget as Budget } from '@/types/hermes'

const asText = (limit: null | number) => (limit === null ? '' : String(limit))

/** Accepts "1,5" as well; null means no limit, undefined that it is not an amount. */
export function parseLimit(text: string): null | number | undefined {
  const value = text.trim().replace(',', '.').replace(/^\$/, '')

  if (!value) {
    return null
  }

  return /^\d*\.?\d+$/.test(value) ? Number(value) || null : undefined
}

/** Today's spending of runs nobody is waiting for, and the daily limit that pauses them. */
export function BackgroundBudget({ budget, onChange }: { budget: Budget; onChange: () => void }) {
  const { t } = useI18n()
  const b = t.commandCenter.budget
  const [text, setText] = useState(asText(budget.limit_usd))
  const [saving, setSaving] = useState(false)
  const limit = parseLimit(text)

  useEffect(() => setText(asText(budget.limit_usd)), [budget.limit_usd])

  async function save(event: FormEvent) {
    event.preventDefault()

    if (limit === undefined) {
      return
    }

    setSaving(true)

    try {
      await setBackgroundBudget(limit)
      onChange()
    } catch (error) {
      notifyError(error, b.saveFailed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="border-b border-(--ui-stroke-tertiary) pb-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="text-[length:var(--conversation-text-font-size)] font-medium">{b.title}</div>
          <div
            className={cn(
              'mt-0.5 text-[length:var(--conversation-caption-font-size)]',
              budget.reached ? 'text-amber-600 dark:text-amber-300' : 'text-(--ui-text-secondary)'
            )}
            role="status"
          >
            {budget.reached
              ? b.reached(formatCost(budget.spent_usd))
              : budget.limit_usd === null
                ? b.spent(formatCost(budget.spent_usd))
                : b.spentOf(formatCost(budget.spent_usd), formatCost(budget.limit_usd))}
          </div>
        </div>
        <form className="flex items-center gap-2" onSubmit={event => void save(event)}>
          <span className="text-(--ui-text-tertiary)">$</span>
          <Input
            aria-invalid={limit === undefined}
            aria-label={b.limit}
            className="w-28"
            inputMode="decimal"
            onChange={event => setText(event.target.value)}
            placeholder={b.noLimit}
            size="sm"
            value={text}
          />
          <Button disabled={saving || limit === undefined || limit === budget.limit_usd} size="sm" type="submit">
            {t.common.save}
          </Button>
        </form>
      </div>
      <p className="mt-2 text-[length:var(--conversation-caption-font-size)] text-(--ui-text-tertiary)">{b.hint}</p>
      {budget.unpriced_runs > 0 && (
        <p className="mt-1 text-[length:var(--conversation-caption-font-size)] text-amber-600 dark:text-amber-300">
          {b.unpriced(budget.unpriced_runs)}
        </p>
      )}
    </section>
  )
}
