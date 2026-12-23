import { useEffect, useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import {
  isTopicFilter,
  type MqttAction,
  type MqttRule,
  type MqttRuleDraft,
  type MqttRules,
  NEW_RULE,
  ruleReady
} from '@/lib/mqtt'
import { type DeliveryTarget, loadDeliveryTargets } from '@/store/direction'
import { saveMqttRule } from '@/store/mqtt'
import { notifyError } from '@/store/notifications'

const ACTIONS: readonly MqttAction[] = ['agent', 'script', 'message']

const SELECT_CLASS =
  'w-full rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1 text-xs outline-none focus:border-(--ui-stroke-secondary)'

interface RuleFormProps {
  data: MqttRules
  onClose: () => void
  rule: MqttRule | null
}

export function RuleForm({ data, onClose, rule }: RuleFormProps) {
  const { t } = useI18n()
  const m = t.messaging.mqtt

  const [draft, setDraft] = useState<MqttRuleDraft>(() => {
    const { id: _id, status: _status, ...fields } = rule ?? { ...NEW_RULE, id: '', status: {} }

    return fields
  })

  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<MqttRuleDraft>) => setDraft(current => ({ ...current, ...patch }))

  const submit = async () => {
    setSaving(true)

    try {
      await saveMqttRule(rule?.id ?? null, draft)
      onClose()
    } catch (err) {
      notifyError(err, m.saveFailed)
      setSaving(false)
    }
  }

  return (
    <form
      className="space-y-3 rounded-lg border border-(--ui-stroke-secondary) px-3 py-3"
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
    >
      <Field hint={m.topicHint} label={m.topic}>
        {id => (
          <Input
            aria-invalid={draft.topic !== '' && !isTopicFilter(draft.topic)}
            autoFocus={!rule}
            className="font-mono"
            id={id}
            onChange={event => set({ topic: event.target.value })}
            placeholder="home/+/temperature"
            value={draft.topic}
          />
        )}
      </Field>

      <Field label={m.name}>
        {id => (
          <Input
            id={id}
            onChange={event => set({ name: event.target.value })}
            placeholder={m.namePlaceholder}
            value={draft.name}
          />
        )}
      </Field>

      <div className="space-y-1.5">
        <SegmentedControl
          onChange={action => set({ action })}
          options={ACTIONS.map(id => ({ id, label: m.actions[id] }))}
          value={draft.action}
        />
        <p className="text-xs text-(--ui-text-tertiary)">{m.actionHints[draft.action]}</p>
      </div>

      {draft.action === 'agent' && (
        <Field label={m.prompt}>
          {id => (
            <Textarea
              id={id}
              onChange={event => set({ prompt: event.target.value })}
              placeholder={m.promptPlaceholder}
              rows={5}
              value={draft.prompt}
            />
          )}
        </Field>
      )}

      {draft.action === 'message' && (
        <Field hint={m.textHint} label={m.text}>
          {id => (
            <Textarea
              id={id}
              onChange={event => set({ text: event.target.value })}
              placeholder={m.textPlaceholder}
              rows={2}
              value={draft.text}
            />
          )}
        </Field>
      )}

      {draft.action !== 'message' && (
        <Field
          hint={draft.action === 'script' ? m.scriptHint(data.scripts_dir) : m.filterHint(data.scripts_dir)}
          label={draft.action === 'script' ? m.script : m.filter}
        >
          {id => (
            <select
              className={SELECT_CLASS}
              id={id}
              onChange={event => set({ script: event.target.value })}
              value={draft.script}
            >
              <option value="">{draft.action === 'script' ? m.chooseScript : m.noFilter}</option>
              {[...new Set([...data.scripts, draft.script])].filter(Boolean).map(script => (
                <option key={script} value={script}>
                  {script}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}

      <DeliverField onChange={deliver => set({ deliver })} value={draft.deliver} />

      <Field hint={m.cooldownHint} label={m.cooldown}>
        {id => (
          <Input
            className="w-28"
            id={id}
            min={0}
            onChange={event => set({ cooldown: Math.max(0, Math.floor(Number(event.target.value)) || 0) })}
            type="number"
            value={draft.cooldown}
          />
        )}
      </Field>

      <Check checked={draft.only_changes} label={m.onlyChanges} onChange={only_changes => set({ only_changes })} />
      {draft.action === 'agent' && (
        <Check
          checked={draft.all_tools}
          hint={m.allToolsHint}
          label={m.allTools}
          onChange={all_tools => set({ all_tools })}
        />
      )}

      <div className="flex gap-2">
        <Button disabled={saving || !ruleReady(draft)} size="xs" type="submit">
          {t.common.save}
        </Button>
        <Button onClick={onClose} size="xs" type="button" variant="text">
          {t.common.cancel}
        </Button>
      </div>
    </form>
  )
}

/** A messenger, a topic, or nowhere. A hand-written target (a chat id, a list) is kept as an option. */
function DeliverField({ onChange, value }: { onChange: (deliver: string) => void; value: string }) {
  const { t } = useI18n()
  const m = t.messaging.mqtt
  const [targets, setTargets] = useState<DeliveryTarget[]>([])
  const toTopic = value.startsWith('mqtt:')

  useEffect(() => {
    let live = true

    loadDeliveryTargets()
      .then(list => live && setTargets(list.filter(target => target.id !== 'local' && target.id !== 'mqtt')))
      .catch(() => undefined)

    return () => {
      live = false
    }
  }, [])

  const known = toTopic || value === 'local' || targets.some(target => target.id === value)

  return (
    <Field hint={toTopic ? m.deliverTopicHint : undefined} label={m.deliver}>
      {id => (
        <div className="space-y-2">
          <select
            className={SELECT_CLASS}
            id={id}
            onChange={event => onChange(event.target.value)}
            value={toTopic ? 'mqtt:' : value}
          >
            <option value="local">{m.deliverLocal}</option>
            {targets.map(target => (
              <option disabled={!target.home_target_set} key={target.id} value={target.id}>
                {target.name}
                {target.home_target_set ? '' : ` — ${t.direction.reminderNeedsHome}`}
              </option>
            ))}
            <option value="mqtt:">{m.deliverTopic}</option>
            {!known && <option value={value}>{value}</option>}
          </select>
          {toTopic && (
            <Input
              aria-label={m.deliverTopic}
              className="font-mono"
              onChange={event => onChange(`mqtt:${event.target.value.trim()}`)}
              placeholder="home/fan/set"
              value={value.slice('mqtt:'.length)}
            />
          )}
        </div>
      )}
    </Field>
  )
}

interface FieldProps {
  children: (id: string) => React.ReactNode
  hint?: string
  label: string
}

function Field({ children, hint, label }: FieldProps) {
  const id = useId()

  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-(--ui-text-secondary)" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-(--ui-text-tertiary)">{hint}</p>}
    </div>
  )
}

interface CheckProps {
  checked: boolean
  hint?: string
  label: string
  onChange: (checked: boolean) => void
}

function Check({ checked, hint, label, onChange }: CheckProps) {
  return (
    <label className="flex items-start gap-2 text-xs">
      <Checkbox checked={checked} onCheckedChange={next => onChange(next === true)} />
      <span>
        {label}
        {hint && <span className="block text-(--ui-text-tertiary)">{hint}</span>}
      </span>
    </label>
  )
}
