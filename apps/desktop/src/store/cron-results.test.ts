import { beforeEach, expect, it, vi } from 'vitest'

import type { CronJob } from '@/types/hermes'

import { $cronJobs } from './cron'
import { finishedJobs, plainPreview, watchCronResults } from './cron-results'
import { $notifications } from './notifications'

const job = (over: Partial<CronJob> = {}): CronJob => ({
  deliver: 'local',
  enabled: true,
  id: 'j',
  last_run_at: '2026-01-02',
  last_status: 'ok',
  name: 'Brief',
  ...over
})

const before = [job({ last_run_at: '2026-01-01' })]

it('tells about new results that nobody else delivers, and about failures', () => {
  expect(finishedJobs([job()], before)).toHaveLength(1)
  expect(finishedJobs([job({ deliver: 'telegram', last_status: 'error' })], before)).toHaveLength(1)

  // The list as it was, the first list after start, nothing to report, already sent to a messenger.
  expect(finishedJobs(before, before)).toEqual([])
  expect(finishedJobs([job()], [])).toEqual([])
  expect(finishedJobs([job({ last_silent: true })], before)).toEqual([])
  expect(finishedJobs([job({ deliver: 'telegram' })], before)).toEqual([])
})

it('tells once a day that the daily limit holds jobs back', () => {
  window.hermesDesktop = { api: vi.fn() } as never
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const skipped = (at: string) => job({ last_run_at: '2026-01-01', last_skipped_at: at, last_status: 'skipped' })

  $cronJobs.set(before)
  const stop = watchCronResults(vi.fn())
  $cronJobs.set([skipped('2026-01-02T08:00')])
  $cronJobs.set([skipped('2026-01-02T09:00')])
  stop()

  expect($notifications.get()).toHaveLength(1)
})

it('shows a plain notification itself, without looking for a chat', async () => {
  const api = vi.fn()

  window.hermesDesktop = { api } as never
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  $cronJobs.set(before)
  const stop = watchCronResults(vi.fn())
  $cronJobs.set([job({ last_event: 'New file: a.pdf', notice: '' })])
  await vi.waitFor(() => expect($notifications.get()).toHaveLength(1))
  stop()

  expect($notifications.get()[0]).toMatchObject({ message: 'New file: a.pdf', title: 'Brief' })
  expect(api).not.toHaveBeenCalled()
})

it('previews an answer as plain text', () => {
  expect(plainPreview('## Today\n\n- **Pay** the [bill](https://a.b)\n1. Call')).toBe('Today Pay the bill Call')
})

beforeEach(() => $notifications.set([]))

it('shows the result with a way to open it', async () => {
  const api = vi.fn(async ({ path }: { path: string }) =>
    path.includes('/runs')
      ? { runs: [{ id: 'cron_j_1' }] }
      : {
          messages: [
            { content: 'prompt', role: 'user' },
            { content: '**Two** cards today', role: 'assistant' }
          ]
        }
  )

  window.hermesDesktop = { api } as never
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const open = vi.fn()

  $cronJobs.set(before)
  const stop = watchCronResults(open)
  $cronJobs.set([job()])
  await vi.waitFor(() => expect($notifications.get()).toHaveLength(1))

  expect($notifications.get()[0]).toMatchObject({ message: 'Two cards today', title: 'Brief: done' })
  $notifications.get()[0].action?.onClick()
  expect(open).toHaveBeenCalledWith('cron_j_1')
  stop()
})
