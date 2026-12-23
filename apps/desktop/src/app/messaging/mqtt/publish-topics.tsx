import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { isTopicFilter, parseTopics } from '@/lib/mqtt'
import { savePublishTopics } from '@/store/mqtt'
import { notifyError } from '@/store/notifications'

/** Where Hermes may publish. Nothing by default. */
export function PublishTopics({ topics }: { topics: string[] }) {
  const { t } = useI18n()
  const m = t.messaging.mqtt
  // null = not being edited, so an outside change of the config shows up.
  const [draft, setDraft] = useState<null | string>(null)
  const parsed = parseTopics(draft ?? '')

  const save = async () => {
    try {
      await savePublishTopics(parsed)
      setDraft(null)
    } catch (err) {
      notifyError(err, m.saveFailed)
    }
  }

  return (
    <section>
      <h4 className="text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{m.publish}</h4>
      <p className="mt-1 text-[length:var(--conversation-caption-font-size)] leading-(--conversation-caption-line-height) text-(--ui-text-tertiary)">
        {m.publishHint}
      </p>
      <Textarea
        aria-label={m.publish}
        className="mt-2 font-mono"
        onChange={event => setDraft(event.target.value)}
        placeholder="home/+/set"
        rows={2}
        value={draft ?? topics.join('\n')}
      />
      {draft !== null && (
        <div className="mt-2 flex items-center gap-2">
          <Button disabled={!parsed.every(isTopicFilter)} onClick={() => void save()} size="xs">
            {t.common.save}
          </Button>
          <Button onClick={() => setDraft(null)} size="xs" variant="text">
            {t.common.cancel}
          </Button>
          {!parsed.every(isTopicFilter) && <span className="text-xs text-destructive">{m.badTopic}</span>}
        </div>
      )}
    </section>
  )
}
