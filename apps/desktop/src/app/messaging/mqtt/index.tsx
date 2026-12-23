import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import type { MessagingPlatformInfo } from '@/hermes'
import { useI18n } from '@/i18n'
import { Plus } from '@/lib/icons'
import { $mqtt, refreshMqtt } from '@/store/mqtt'

import { PublishTopics } from './publish-topics'
import { RuleForm } from './rule-form'
import { RuleRow } from './rule-row'

const POLL_MS = 3000

/** Rules and allowed topics, on the MQTT page of Messaging. */
export function MqttRulesSection({ platform }: { platform: MessagingPlatformInfo }) {
  const m = useI18n().t.messaging.mqtt
  const { data, error } = useStore($mqtt)
  // 'new' or the id of the rule being edited.
  const [editing, setEditing] = useState<null | string>(null)

  useEffect(() => {
    void refreshMqtt()
    const id = window.setInterval(() => void (document.hidden || refreshMqtt()), POLL_MS)

    return () => window.clearInterval(id)
  }, [])

  if (!data) {
    return error ? <p className="text-xs text-destructive">{error}</p> : null
  }

  return (
    <>
      <section>
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{m.rules}</h4>
          <Button disabled={editing === 'new'} onClick={() => setEditing('new')} size="xs" variant="textStrong">
            <Plus className="size-3.5" />
            {m.addRule}
          </Button>
        </div>
        <p className="mt-1 text-[length:var(--conversation-caption-font-size)] leading-(--conversation-caption-line-height) text-(--ui-text-tertiary)">
          {m.rulesHint}
        </p>
        {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        {data.problems.map(problem => (
          <p className="mt-2 text-xs text-amber-600 dark:text-amber-300" key={problem}>
            {problem}
          </p>
        ))}

        <div className="mt-3 space-y-2">
          {editing === 'new' && <RuleForm data={data} onClose={() => setEditing(null)} rule={null} />}
          {data.rules.map(rule =>
            editing === rule.id ? (
              <RuleForm data={data} key={rule.id} onClose={() => setEditing(null)} rule={rule} />
            ) : (
              <RuleRow
                connected={platform.state === 'connected'}
                key={rule.id}
                onEdit={() => setEditing(rule.id)}
                rule={rule}
              />
            )
          )}
        </div>
      </section>

      <PublishTopics topics={data.publish_topics} />
    </>
  )
}
