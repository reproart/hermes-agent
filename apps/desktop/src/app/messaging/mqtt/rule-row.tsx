import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { Pencil, Play, Trash2 } from '@/lib/icons'
import { localeDateFormat } from '@/lib/locale-format'
import { hasWildcard, type MqttRule } from '@/lib/mqtt'
import { cn } from '@/lib/utils'
import { deleteMqttRule, runMqttRule, saveMqttRule } from '@/store/mqtt'
import { notifyError } from '@/store/notifications'

const timeFormat = localeDateFormat({
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  month: 'short',
  second: '2-digit'
})

const formatTime = (epochSeconds: number) => timeFormat().format(new Date(epochSeconds * 1000))

interface RuleRowProps {
  connected: boolean
  onEdit: () => void
  rule: MqttRule
}

export function RuleRow({ connected, onEdit, rule }: RuleRowProps) {
  const { t } = useI18n()
  const m = t.messaging.mqtt
  const [trying, setTrying] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { last_message: message, last_run: run } = rule.status
  const name = rule.name || rule.topic

  return (
    <div className="rounded-lg border border-(--ui-stroke-tertiary) px-3 py-2">
      <div className="flex items-center gap-2">
        <Switch
          aria-label={name}
          checked={rule.enabled}
          onCheckedChange={enabled =>
            void saveMqttRule(rule.id, { enabled }).catch(err => notifyError(err, m.saveFailed))
          }
          size="xs"
        />
        <div className={cn('min-w-0 flex-1', !rule.enabled && 'opacity-60')}>
          <div className="truncate text-[length:var(--conversation-text-font-size)] font-medium">{name}</div>
          <div className="truncate text-xs text-(--ui-text-tertiary)">
            {rule.name && <span className="font-mono">{rule.topic} · </span>}
            {m.actions[rule.action]} · {rule.deliver === 'local' ? m.deliverLocal : rule.deliver}
          </div>
        </div>
        <Button
          aria-label={m.tryRule}
          onClick={() => setTrying(open => !open)}
          size="icon-xs"
          title={m.tryRule}
          variant="ghost"
        >
          <Play className="size-3.5" />
        </Button>
        <Button aria-label={m.editRule} onClick={onEdit} size="icon-xs" title={m.editRule} variant="ghost">
          <Pencil className="size-3.5" />
        </Button>
        <Button
          aria-label={t.common.delete}
          onClick={() => setDeleting(true)}
          size="icon-xs"
          title={t.common.delete}
          variant="ghost"
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>

      <dl className="mt-2 space-y-1 text-xs text-(--ui-text-secondary)">
        {message ? (
          <StatusLine at={message.at} label={m.lastMessage} text={message.payload}>
            {message.skipped && (m.skipped[message.skipped] ?? message.skipped)}
          </StatusLine>
        ) : (
          <p className="text-(--ui-text-tertiary)">{m.noMessages}</p>
        )}
        {run && (
          <StatusLine at={run.at} bad={run.state === 'failed'} label={m.lastRun} text={run.detail}>
            {m.runStates[run.state] ?? run.state}
          </StatusLine>
        )}
      </dl>

      {trying && <TryForm connected={connected} onClose={() => setTrying(false)} rule={rule} />}

      <ConfirmDialog
        confirmLabel={t.common.delete}
        description={m.deleteHint}
        destructive
        onClose={() => setDeleting(false)}
        onConfirm={() => deleteMqttRule(rule.id)}
        open={deleting}
        title={m.deleteTitle(name)}
      />
    </div>
  )
}

interface StatusLineProps extends React.PropsWithChildren {
  at: number
  bad?: boolean
  label: string
  text: string
}

function StatusLine({ at, bad = false, children, label, text }: StatusLineProps) {
  return (
    <div>
      <dt className="text-(--ui-text-tertiary)">
        {label}, {formatTime(at)}
        {children && <span className={cn(bad && 'text-destructive')}> — {children}</span>}
      </dt>
      {text && <dd className="line-clamp-3 font-mono whitespace-pre-wrap wrap-anywhere">{text}</dd>}
    </div>
  )
}

function TryForm({ connected, onClose, rule }: { connected: boolean; onClose: () => void; rule: MqttRule }) {
  const { t } = useI18n()
  const m = t.messaging.mqtt
  const last = rule.status.last_message
  const [topic, setTopic] = useState(last?.topic ?? (hasWildcard(rule.topic) ? '' : rule.topic))
  const [payload, setPayload] = useState(last && last.skipped !== 'unreadable' ? last.payload : '')

  const submit = async () => {
    try {
      await runMqttRule(rule.id, topic.trim(), payload)
      onClose()
    } catch (err) {
      notifyError(err, m.runFailed)
    }
  }

  return (
    <form
      className="mt-3 space-y-2 border-t border-(--ui-stroke-tertiary) pt-3"
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
    >
      <p className="text-xs text-(--ui-text-tertiary)">{connected ? m.tryHint : m.tryOffline}</p>
      <Input
        aria-label={m.topic}
        className="font-mono"
        onChange={event => setTopic(event.target.value)}
        placeholder={m.topic}
        value={topic}
      />
      <Textarea
        aria-label={m.message}
        className="font-mono"
        onChange={event => setPayload(event.target.value)}
        placeholder={m.message}
        rows={2}
        value={payload}
      />
      <div className="flex gap-2">
        <Button disabled={!connected || !topic.trim() || hasWildcard(topic)} size="xs" type="submit">
          {m.run}
        </Button>
        <Button onClick={onClose} size="xs" type="button" variant="text">
          {t.common.cancel}
        </Button>
      </div>
    </form>
  )
}
