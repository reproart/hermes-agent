import type { Translations } from '@/i18n'
import type { CronJob, CronJobSchedule } from '@/types/hermes'

export type EventSource = 'card' | 'feed' | 'file'

export const EVENT_SOURCES: readonly EventSource[] = ['file', 'feed', 'card']

/** What to wait for, as the form holds it. */
export interface EventDraft {
  at: string
  days: number
  deep: boolean
  folder: string
  /** File types as people list them, "pdf, docx"; a pattern with * is taken as it is. */
  kinds: string
  on: EventSource
  topic: string
}

export const NEW_EVENT: EventDraft = { at: '09:00', days: 0, deep: false, folder: '', kinds: '', on: 'file', topic: '' }

export const isEventJob = (job: Pick<CronJob, 'schedule'>): boolean => job.schedule?.kind === 'event'

function patternOf(kinds: string): string {
  const text = kinds.trim()

  if (text.includes('*')) {
    return text
  }

  const types = [
    ...new Set(
      text
        .toLowerCase()
        .split(/[\s,;]+/)
        .map(type => type.replace(/^\./, ''))
    )
  ].filter(Boolean)

  return types.length === 0 ? '*' : types.length === 1 ? `*.${types[0]}` : `*.{${types.join(',')}}`
}

function kindsOf(pattern: string): string {
  if (pattern === '*') {
    return ''
  }

  const types = pattern.match(/^\*\.(?:\{([^{}*?]+)\}|([^{}*?.]+))$/)

  return types ? (types[1] ?? types[2]).split(',').join(', ') : pattern
}

/** The engine's schedule string for an event, see cron/events.py. */
export function eventSchedule(draft: EventDraft): string {
  if (draft.on === 'file') {
    return `on file ${draft.folder.replace(/[\\/]+$/, '')}/${draft.deep ? '**/' : ''}${patternOf(draft.kinds)}`
  }

  if (draft.on === 'feed') {
    return `on feed ${draft.topic.trim().replace(/\s+/g, ' ')}`.trim()
  }

  return `on card due ${draft.days}d at ${draft.at || NEW_EVENT.at}`
}

export function eventDraft(schedule: CronJobSchedule): EventDraft {
  return {
    at: schedule.at ?? NEW_EVENT.at,
    days: schedule.days ?? 0,
    deep: schedule.deep ?? false,
    folder: schedule.folder ?? '',
    kinds: kindsOf(schedule.pattern ?? '*'),
    on: schedule.on ?? 'file',
    topic: schedule.topic ?? ''
  }
}

/** The draft in the shape of a stored schedule. */
export const eventFields = ({ kinds, ...draft }: EventDraft): CronJobSchedule => ({
  ...draft,
  pattern: patternOf(kinds)
})

export const eventReady = (draft: EventDraft): boolean => draft.on !== 'file' || draft.folder.trim() !== ''

/** "New file in Downloads (pdf)" for a list or a heading. */
export function eventText(schedule: CronJobSchedule, e: Translations['cron']['events']): string {
  const draft = eventDraft(schedule)

  if (draft.on === 'file') {
    return e.fileText(draft.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? draft.folder, draft.kinds)
  }

  return draft.on === 'feed' ? e.feedText(draft.topic) : e.cardText(draft.days, draft.at)
}

/** What went wrong with an event in the user's language: `error` is a job's `event_error` or a failed request. */
export function eventErrorText(error: unknown, e: Translations['cron']['events']): null | string {
  const raw = error instanceof Error ? error.message : JSON.stringify(error)
  const code = raw?.match(/"code"\s*:\s*"(\w+)"/)?.[1]

  if (!code) {
    return null
  }

  return e.errors[code] ?? raw.match(/"(?:message|text)"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? null
}
