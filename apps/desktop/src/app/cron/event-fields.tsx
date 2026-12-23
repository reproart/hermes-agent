import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import type { EventDraft } from '@/lib/cron-events'

import { Field, FieldHint } from './field'

interface EventFieldsProps {
  draft: EventDraft
  onChange: (patch: Partial<EventDraft>) => void
}

/** Which file, feed item or deadline exactly. */
export function EventFields({ draft, onChange }: EventFieldsProps) {
  const e = useI18n().t.cron.events

  if (draft.on === 'feed') {
    return (
      <Field htmlFor="cron-topic" label={e.topic}>
        <Input
          id="cron-topic"
          onChange={event => onChange({ topic: event.target.value })}
          placeholder={e.topicPlaceholder}
          value={draft.topic}
        />
        <FieldHint>{e.topicHint}</FieldHint>
      </Field>
    )
  }

  if (draft.on === 'card') {
    return (
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field htmlFor="cron-days" label={e.days}>
          <Input
            id="cron-days"
            max={60}
            min={0}
            onChange={event =>
              onChange({ days: Math.min(60, Math.max(0, Math.floor(Number(event.target.value)) || 0)) })
            }
            type="number"
            value={draft.days}
          />
          <FieldHint>{e.daysHint}</FieldHint>
        </Field>
        <Field htmlFor="cron-at" label={e.at}>
          <Input id="cron-at" onChange={event => onChange({ at: event.target.value })} type="time" value={draft.at} />
        </Field>
      </div>
    )
  }

  const chooseFolder = async () => {
    const [folder] = await window.hermesDesktop.selectPaths({
      directories: true,
      multiple: false,
      title: e.chooseFolder
    })

    if (folder) {
      onChange({ folder })
    }
  }

  return (
    <>
      <Field htmlFor="cron-folder" label={e.folder}>
        <div className="flex gap-2">
          <Input
            className="font-mono"
            id="cron-folder"
            onChange={event => onChange({ folder: event.target.value })}
            placeholder="~/Downloads"
            value={draft.folder}
          />
          <Button onClick={() => void chooseFolder()} type="button" variant="outline">
            {e.chooseFolder}
          </Button>
        </div>
      </Field>
      <Field htmlFor="cron-kinds" label={e.kinds}>
        <Input
          id="cron-kinds"
          onChange={event => onChange({ kinds: event.target.value })}
          placeholder={e.kindsPlaceholder}
          value={draft.kinds}
        />
      </Field>
      <label className="flex items-center gap-2 text-xs">
        <Checkbox checked={draft.deep} onCheckedChange={next => onChange({ deep: next === true })} />
        {e.deep}
      </label>
    </>
  )
}
