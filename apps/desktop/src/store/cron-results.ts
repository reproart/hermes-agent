import { getCronJobRuns, getSessionMessages } from '@/hermes'
import { translateNow } from '@/i18n'
import type { CronJob } from '@/types/hermes'

import { $cronJobs } from './cron'
import { dispatchNativeNotification, isBackgrounded } from './native-notifications'
import { notify } from './notifications'

const PREVIEW_CHARS = 160

/** Jobs that ran since the previous list and have something to tell here: a failure, or a result no messenger was sent. */
export function finishedJobs(next: readonly CronJob[], previous: readonly CronJob[]): CronJob[] {
  const before = new Map(previous.map(job => [job.id, job.last_run_at]))

  return next.filter(
    job =>
      before.has(job.id) &&
      job.last_run_at &&
      job.last_run_at !== before.get(job.id) &&
      !job.last_silent &&
      (job.last_status === 'error' || !job.deliver || job.deliver === 'local')
  )
}

/** A job the daily limit has held back since the previous list. */
export function heldBackJob(next: readonly CronJob[], previous: readonly CronJob[]): CronJob | undefined {
  const before = new Map(previous.map(job => [job.id, job.last_skipped_at]))

  return next.find(
    job => job.last_status === 'skipped' && before.has(job.id) && job.last_skipped_at !== before.get(job.id)
  )
}

let toldAboutLimitOn = ''

/** Once a day, however many jobs are waiting. */
function announceLimit() {
  const today = new Date().toDateString()

  if (toldAboutLimitOn === today) {
    return
  }

  toldAboutLimitOn = today
  const title = translateNow('notifications.native.budgetTitle')
  const message = translateNow('notifications.native.budgetBody')

  if (isBackgrounded()) {
    dispatchNativeNotification({ body: message, kind: 'cronDone', title })
  } else {
    notify({ durationMs: 15_000, kind: 'warning', message, title })
  }
}

/** The start of an answer as one plain line. */
export const plainPreview = (markdown: string): string => {
  const text = markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[#>*-]+|\d+\.)\s+/gm, '')
    .replace(/[*`_]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text
}

async function announce(job: CronJob, open: (sessionId: string) => void) {
  const failed = job.last_status === 'error'
  const [run] = await getCronJobRuns(job.id, 1).catch(() => [])
  let message = failed ? (job.last_error ?? '') : ''

  if (!failed && run) {
    const { messages } = await getSessionMessages(run.id, run.profile).catch(() => ({ messages: [] }))
    const answer = messages.findLast(item => item.role === 'assistant' && typeof item.content === 'string')

    message = plainPreview(String(answer?.content ?? ''))
  }

  const title = translateNow(
    failed ? 'notifications.native.cronFailedTitle' : 'notifications.native.cronDoneTitle',
    job.name || job.id
  )

  if (isBackgrounded()) {
    dispatchNativeNotification({ body: message, kind: 'cronDone', sessionId: run?.id, title })
  } else {
    notify({
      action: run && { label: translateNow('notifications.native.cronOpen'), onClick: () => open(run.id) },
      durationMs: 15_000,
      kind: failed ? 'error' : 'success',
      message,
      title
    })
  }
}

/** Tell the user about results of scheduled jobs as they appear in the job list. Returns the unsubscribe function. */
export const watchCronResults = (open: (sessionId: string) => void) =>
  $cronJobs.listen((next, previous) => {
    finishedJobs(next, previous).forEach(job => void announce(job, open))

    if (heldBackJob(next, previous)) {
      announceLimit()
    }
  })
