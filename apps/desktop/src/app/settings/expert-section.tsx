import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { getExpert, setExpert } from '@/hermes'
import { useI18n } from '@/i18n'
import { GraduationCap } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { notifyError } from '@/store/notifications'
import type { ExpertSettings, ModelOptionProvider } from '@/types/hermes'

import { CONTROL_TEXT } from './constants'
import { SectionHeading } from './primitives'

interface ExpertSectionProps {
  /** The model that does the talking: the same one is no second opinion. */
  main: { model: string; provider: string } | null
  providers: readonly ModelOptionProvider[]
}

/** The model the agent may ask for a second opinion (plugins/expert). None is chosen at first, and then there is no tool. */
export function ExpertSection({ main, providers }: ExpertSectionProps) {
  const { t } = useI18n()
  const m = t.settings.model
  const copy = m.expert
  const [state, setState] = useState<ExpertSettings | null>(null)
  const [draft, setDraft] = useState({ model: '', provider: '' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getExpert()
      .then(loaded => {
        setState(loaded)
        setDraft({ model: loaded.model, provider: loaded.provider })
      })
      .catch(err => notifyError(err, copy.failed))
  }, [copy.failed])

  if (!state) {
    return null
  }

  const save = async (change: Partial<ExpertSettings>) => {
    setBusy(true)

    try {
      const { ask_first, calls_per_day, model, provider } = { ...state, ...change }
      const saved = await setExpert({ ask_first, calls_per_day, model, provider })
      setState(saved)
      setDraft({ model: saved.model, provider: saved.provider })
    } catch (err) {
      notifyError(err, copy.failed)
    } finally {
      setBusy(false)
    }
  }

  const ready = providers.filter(provider => provider.slug && (provider.models?.length ?? 0) > 0)
  // A model set by hand in config.yaml may not be in the lists: it is shown all the same.
  const known = (list: readonly string[], value: string) => (value && !list.includes(value) ? [value, ...list] : list)

  const names = new Map(ready.map(provider => [provider.slug, provider.name]))
  const models = ready.find(provider => provider.slug === draft.provider)?.models ?? []
  const chosen = Boolean(state.model)
  const changed = draft.model !== state.model || draft.provider !== state.provider
  const sameAsMain = Boolean(draft.model) && draft.model === main?.model && draft.provider === main.provider

  return (
    <section className="grid gap-2.5" data-testid="expert">
      <div className="flex items-center justify-between">
        <SectionHeading icon={GraduationCap} title={copy.title} />
        {chosen && (
          <Button
            disabled={busy}
            onClick={() => void save({ model: '', provider: '' })}
            size="sm"
            type="button"
            variant="textStrong"
          >
            {copy.remove}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{copy.intro}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select onValueChange={provider => setDraft({ model: '', provider })} value={draft.provider}>
          <SelectTrigger aria-label={m.provider} className={cn('min-w-40', CONTROL_TEXT)}>
            <SelectValue placeholder={m.provider} />
          </SelectTrigger>
          <SelectContent>
            {known([...names.keys()], draft.provider).map(slug => (
              <SelectItem key={slug} value={slug}>
                {names.get(slug) ?? slug}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select onValueChange={model => setDraft(current => ({ ...current, model }))} value={draft.model}>
          <SelectTrigger aria-label={m.model} className={cn('min-w-60', CONTROL_TEXT)}>
            <SelectValue placeholder={m.model} />
          </SelectTrigger>
          <SelectContent>
            {known(models, draft.model).map(model => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button disabled={!changed || !draft.model || busy} onClick={() => void save(draft)} size="sm" type="button">
          {t.common.apply}
        </Button>
      </div>
      {sameAsMain && <p className="text-xs text-amber-600 dark:text-amber-400">{copy.sameAsMain}</p>}
      {chosen && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-xs">
          <label className="flex items-center gap-2">
            {copy.perDay}
            <Input
              className={cn('w-20', CONTROL_TEXT)}
              defaultValue={state.calls_per_day}
              disabled={busy}
              key={state.calls_per_day}
              max={10000}
              min={0}
              onBlur={event => {
                const value = Math.trunc(Number(event.target.value))

                if (event.target.value.trim() && value >= 0 && value <= 10000 && value !== state.calls_per_day) {
                  void save({ calls_per_day: value })
                }
              }}
              onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()}
              type="number"
            />
            <span className="text-muted-foreground">{copy.asked(state.asked)}</span>
          </label>
          <label className="flex items-center gap-2">
            {copy.askFirst}
            <Switch
              checked={state.ask_first}
              disabled={busy}
              onCheckedChange={ask_first => void save({ ask_first })}
              size="xs"
            />
          </label>
        </div>
      )}
    </section>
  )
}
