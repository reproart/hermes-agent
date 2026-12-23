import { type FormEvent, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getCronScripts } from '@/hermes'
import { useI18n } from '@/i18n'
import {
  EVENT_SOURCES,
  type EventDraft,
  eventDraft,
  eventErrorText,
  eventFields,
  eventReady,
  eventSchedule,
  type EventSource,
  eventText,
  isEventJob,
  NEW_EVENT
} from '@/lib/cron-events'
import { AlertTriangle } from '@/lib/icons'
import type { CronJob, CronJobCreatePayload, CronScripts } from '@/types/hermes'

import { EventFields } from './event-fields'
import { Field, FieldHint } from './field'
import {
  DEFAULT_DELIVER,
  jobDeliver,
  jobName,
  jobPrompt,
  jobScheduleExpr,
  SCHEDULE_OPTIONS,
  scheduleOptionForExpr,
  scheduleSummary
} from './schedule'

const DELIVERY_VALUES: readonly string[] = ['local', 'telegram', 'discord', 'slack', 'email']

const ACTIONS = ['agent', 'notice', 'script'] as const

type Action = (typeof ACTIONS)[number]

export type EditorState = { job: CronJob; mode: 'edit' } | { mode: 'closed' } | { mode: 'create' }

interface CronEditorDialogProps {
  editor: EditorState
  onClose: () => void
  onSave: (values: CronJobCreatePayload) => Promise<void>
}

const isEventSource = (value: string): value is EventSource => EVENT_SOURCES.some(source => source === value)

export function CronEditorDialog({ editor, onClose, onSave }: CronEditorDialogProps) {
  const { t } = useI18n()
  const c = t.cron
  const e = c.events
  const open = editor.mode !== 'closed'
  const isEdit = editor.mode === 'edit'
  const initial = isEdit ? editor.job : null

  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [schedule, setSchedule] = useState('')
  /** A time preset, or the event to wait for. */
  const [when, setWhen] = useState('daily')
  const [event, setEvent] = useState<EventDraft>(NEW_EVENT)
  const [action, setAction] = useState<Action>('agent')
  const [notice, setNotice] = useState('')
  const [script, setScript] = useState('')
  const [allTools, setAllTools] = useState(false)
  const [scripts, setScripts] = useState<CronScripts>({ folder: '', scripts: [] })
  const [deliver, setDeliver] = useState(DEFAULT_DELIVER)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<null | string>(null)

  const onEvent = isEventSource(when)

  useEffect(() => {
    if (!open) {
      return
    }

    const waits = initial !== null && isEventJob(initial)
    const expr = initial && !waits ? jobScheduleExpr(initial) : (SCHEDULE_OPTIONS[0].expr ?? '')

    setName(initial ? jobName(initial) : '')
    setPrompt(initial ? jobPrompt(initial) : '')
    setSchedule(expr)
    setEvent(waits ? eventDraft(initial.schedule!) : NEW_EVENT)
    setWhen(waits ? (initial.schedule!.on ?? 'file') : scheduleOptionForExpr(expr).value)
    setAction(waits && typeof initial.notice === 'string' ? 'notice' : initial?.no_agent ? 'script' : 'agent')
    setNotice(initial?.notice ?? '')
    setScript(initial?.script ?? '')
    setAllTools(initial?.all_tools ?? false)
    setDeliver(initial ? jobDeliver(initial) : DEFAULT_DELIVER)
    setError(null)
    setSaving(false)
  }, [initial, open])

  useEffect(() => {
    if (open && onEvent) {
      void getCronScripts()
        .then(setScripts)
        .catch(() => undefined)
    }
  }, [onEvent, open])

  function changeWhen(next: string) {
    setWhen(next)
    setError(null)

    if (isEventSource(next)) {
      setEvent(current => ({ ...current, on: next }))

      return
    }

    const option = SCHEDULE_OPTIONS.find(candidate => candidate.value === next)

    if (option?.expr) {
      setSchedule(option.expr)
    } else if (scheduleOptionForExpr(schedule).value !== 'custom') {
      setSchedule('')
    }
  }

  const presetOption = SCHEDULE_OPTIONS.find(candidate => candidate.value === when) ?? SCHEDULE_OPTIONS[0]

  /** What is still missing, or null. */
  function missing(): null | string {
    if (onEvent) {
      if (!eventReady(event)) {
        return e.folderRequired
      }

      return action === 'agent' && !prompt.trim()
        ? e.promptRequired
        : action === 'script' && !script
          ? e.scriptRequired
          : null
    }

    // A script job made elsewhere has no prompt; its time may still be changed here.
    return (prompt.trim() || initial?.no_agent) && schedule.trim() ? null : c.promptScheduleRequired
  }

  async function submit(submitted: FormEvent) {
    submitted.preventDefault()
    const problem = missing()

    if (problem) {
      setError(problem)

      return
    }

    setSaving(true)
    setError(null)

    try {
      await onSave({
        deliver,
        // Without a prompt there is nothing to name it after.
        name: name.trim() || (onEvent && action !== 'agent' ? eventText(eventFields(event), e) : ''),
        prompt: prompt.trim(),
        schedule: onEvent ? eventSchedule(event) : schedule.trim(),
        ...(onEvent && {
          all_tools: allTools,
          no_agent: action === 'script',
          notice: action === 'notice' ? notice.trim() : null,
          // A script may also prepare the data for an agent; the form leaves such a one alone.
          ...(action === 'script' ? { script } : initial?.no_agent && { script: null })
        })
      })
    } catch (err) {
      setError(eventErrorText(err, e) ?? (err instanceof Error ? err.message : c.failedSave))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog onOpenChange={value => !value && !saving && onClose()} open={open}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? c.editTitle : c.createTitle}</DialogTitle>
          <DialogDescription>{isEdit ? c.editDesc : c.createDesc}</DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={submit}>
          <Field htmlFor="cron-name" label={c.nameLabel} optional optionalLabel={c.optional}>
            <Input
              autoFocus
              id="cron-name"
              onChange={input => setName(input.target.value)}
              placeholder={c.namePlaceholder}
              value={name}
            />
          </Field>

          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field htmlFor="cron-frequency" label={c.frequencyLabel}>
              <Select onValueChange={changeWhen} value={when}>
                <SelectTrigger className="h-9 rounded-md" id="cron-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-96">
                  <SelectGroup>
                    <SelectLabel>{e.byTime}</SelectLabel>
                    {SCHEDULE_OPTIONS.map(option => (
                      <SelectItem key={option.value} value={option.value}>
                        {c.scheduleLabels[option.value]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectGroup>
                    <SelectLabel>{e.byEvent}</SelectLabel>
                    {EVENT_SOURCES.map(source => (
                      <SelectItem key={source} value={source}>
                        {e.sources[source]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field htmlFor="cron-deliver" label={c.deliverLabel}>
              <Select onValueChange={setDeliver} value={deliver}>
                <SelectTrigger className="h-9 rounded-md" id="cron-deliver">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...DELIVERY_VALUES, deliver])].map(value => (
                    <SelectItem key={value} value={value}>
                      {c.deliveryLabels[value] ?? value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          {onEvent ? (
            <>
              <EventFields draft={event} onChange={patch => setEvent(current => ({ ...current, ...patch }))} />
              <div className="grid gap-1.5">
                <SegmentedControl
                  onChange={setAction}
                  options={ACTIONS.map(id => ({ id, label: e.actions[id] }))}
                  value={action}
                />
                <FieldHint>{e.actionHints[action]}</FieldHint>
              </div>
            </>
          ) : when === 'custom' ? (
            <Field htmlFor="cron-schedule" label={c.customScheduleLabel}>
              <Input
                className="font-mono"
                id="cron-schedule"
                onChange={input => setSchedule(input.target.value)}
                placeholder={c.customPlaceholder}
                value={schedule}
              />
              <FieldHint>{c.customHint}</FieldHint>
            </Field>
          ) : (
            <div className="rounded-md bg-(--ui-bg-quinary) px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">{scheduleSummary(presetOption, schedule, c)}</span>
                <span className="font-mono text-muted-foreground">{schedule}</span>
              </div>
            </div>
          )}

          {(!onEvent || action === 'agent') && (
            <Field htmlFor="cron-prompt" label={c.promptLabel}>
              <Textarea
                className="min-h-24 font-mono"
                id="cron-prompt"
                onChange={input => setPrompt(input.target.value)}
                placeholder={onEvent ? e.promptPlaceholders[event.on] : c.promptPlaceholder}
                value={prompt}
              />
            </Field>
          )}

          {onEvent && action === 'agent' && (
            <label className="flex items-start gap-2 text-xs">
              <Checkbox checked={allTools} onCheckedChange={next => setAllTools(next === true)} />
              <span>
                {e.allTools}
                <span className="block text-muted-foreground">{e.allToolsHints[event.on]}</span>
              </span>
            </label>
          )}

          {onEvent && action === 'notice' && (
            <Field htmlFor="cron-notice" label={e.notice} optional optionalLabel={c.optional}>
              <Textarea
                id="cron-notice"
                onChange={input => setNotice(input.target.value)}
                placeholder={e.noticePlaceholders[event.on]}
                rows={2}
                value={notice}
              />
              <FieldHint>{e.noticeHints[event.on]}</FieldHint>
            </Field>
          )}

          {onEvent && action === 'script' && (
            <Field htmlFor="cron-script" label={e.script}>
              <Select onValueChange={setScript} value={script}>
                <SelectTrigger className="h-9 rounded-md" id="cron-script">
                  <SelectValue placeholder={e.chooseScript} />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...scripts.scripts, script])].filter(Boolean).map(file => (
                    <SelectItem key={file} value={file}>
                      {file}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldHint>{e.scriptHint(scripts.folder)}</FieldHint>
            </Field>
          )}

          {error && (
            <div
              className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter>
            <Button disabled={saving} onClick={onClose} type="button" variant="outline">
              {t.common.cancel}
            </Button>
            <Button disabled={saving} type="submit">
              {saving ? t.common.saving : isEdit ? c.saveChanges : c.createAction}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
