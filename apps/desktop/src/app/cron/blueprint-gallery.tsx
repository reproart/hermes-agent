import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { type CronJob, getCronBlueprints, instantiateCronBlueprint } from '@/hermes'
import { useI18n } from '@/i18n'
import { LOCALE_META } from '@/i18n/languages'
import type { CronBlueprint, CronBlueprintField } from '@/types/hermes'

import { blueprintFields, initialBlueprintValues } from './blueprints'

interface BlueprintGalleryProps {
  onCreated: (job: CronJob) => void
}

/** The ready-made automations of the engine (cron/blueprint_catalog.py): pick one, fill in a short form. */
export function BlueprintGallery({ onCreated }: BlueprintGalleryProps) {
  const { t } = useI18n()
  const copy = t.cron.blueprints
  const [blueprints, setBlueprints] = useState<CronBlueprint[] | null>(null)
  const [error, setError] = useState<null | string>(null)
  const [picked, setPicked] = useState<CronBlueprint | null>(null)
  const term = (text: string) => copy.terms[text] ?? text

  useEffect(() => {
    getCronBlueprints()
      .then(setBlueprints)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-4 px-6 py-6">
        <header className="space-y-1">
          <h3 className="text-xl font-semibold tracking-tight">{copy.title}</h3>
          <p className="text-sm text-muted-foreground">{copy.intro}</p>
        </header>
        {error && (
          <p className="text-sm text-destructive">
            {copy.failedLoad} {error}
          </p>
        )}
        <ul className="grid gap-2 sm:grid-cols-2">
          {blueprints?.map(blueprint => (
            <li key={blueprint.key}>
              <button
                className="flex h-full w-full flex-col gap-1 rounded-md border border-(--ui-stroke-tertiary) px-3 py-2.5 text-left hover:bg-(--chrome-action-hover) focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                onClick={() => setPicked(blueprint)}
                type="button"
              >
                <span className="text-sm font-medium">{term(blueprint.title)}</span>
                <span className="text-xs text-muted-foreground">{term(blueprint.description)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {picked && (
        <BlueprintDialog blueprint={picked} key={picked.key} onClose={() => setPicked(null)} onCreated={onCreated} />
      )}
    </div>
  )
}

interface BlueprintDialogProps extends BlueprintGalleryProps {
  blueprint: CronBlueprint
  onClose: () => void
}

function BlueprintDialog({ blueprint, onClose, onCreated }: BlueprintDialogProps) {
  const { locale, t } = useI18n()
  const copy = t.cron.blueprints
  const term = (text: string) => copy.terms[text] ?? text
  const fields = blueprintFields(blueprint)
  const [values, setValues] = useState(() => initialBlueprintValues(blueprint, term))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<null | string>(null)

  const optionLabel = (field: CronBlueprintField, option: string) =>
    field.name === 'deliver' ? (t.cron.deliveryLabels[option] ?? option) : term(option)

  const submit = async () => {
    const empty = fields.find(field => !field.optional && !values[field.name]?.trim())

    if (empty) {
      setError(copy.required(term(empty.label)))

      return
    }

    setSaving(true)
    setError(null)

    try {
      onCreated(
        await instantiateCronBlueprint({
          blueprint: blueprint.key,
          language: locale === 'en' ? undefined : LOCALE_META[locale].englishName,
          name: term(blueprint.title),
          values
        })
      )
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.cron.failedSave)
      setSaving(false)
    }
  }

  return (
    <Dialog onOpenChange={open => !open && !saving && onClose()} open>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{term(blueprint.title)}</DialogTitle>
          <DialogDescription>{term(blueprint.description)}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={event => {
            event.preventDefault()
            void submit()
          }}
        >
          {fields.map(field => {
            const id = `blueprint-${field.name}`
            const value = values[field.name] ?? ''
            const change = (next: string) => setValues(current => ({ ...current, [field.name]: next }))

            return (
              <div className="grid gap-1.5" key={field.name}>
                <label className="text-xs font-medium" htmlFor={id}>
                  {term(field.label)}
                </label>
                {field.type === 'text' ? (
                  <Textarea className="min-h-16" id={id} onChange={event => change(event.target.value)} value={value} />
                ) : field.type === 'time' ? (
                  <Input
                    className="w-32"
                    id={id}
                    onChange={event => change(event.target.value)}
                    type="time"
                    value={value}
                  />
                ) : (
                  <Select onValueChange={change} value={value}>
                    <SelectTrigger className="h-9 rounded-md" id={id}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {field.options.map(option => (
                        <SelectItem key={option} value={option}>
                          {optionLabel(field, option)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {field.type === 'enum' && field.name !== 'deliver' && field.help && term(field.help) && (
                  <p className="text-xs text-muted-foreground">{term(field.help)}</p>
                )}
              </div>
            )
          })}
          <p className="text-xs text-muted-foreground">{copy.where}</p>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button disabled={saving} onClick={onClose} type="button" variant="outline">
              {t.common.cancel}
            </Button>
            <Button disabled={saving} type="submit">
              {saving ? t.common.saving : copy.turnOn}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
