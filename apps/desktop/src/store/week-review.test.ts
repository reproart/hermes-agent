import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { $weekReview, refreshWeek, showWeek } from './week-review'

const api = vi.fn()
const answer = (added: number) => ({ activity: {}, added, done: [] })

beforeEach(() => {
  api.mockReset()
  vi.stubGlobal('window', { hermesDesktop: { api } })
})

afterEach(() => vi.unstubAllGlobals())

it('shows the week asked for last, whichever answer comes first', async () => {
  let late: (value: unknown) => void = () => undefined
  api.mockImplementationOnce(() => new Promise(resolve => (late = resolve))).mockResolvedValueOnce(answer(2))

  const first = showWeek(-1)
  await showWeek(-2)
  late(answer(1))
  await first

  expect($weekReview.get()).toMatchObject({ data: { added: 2 }, offset: -2 })
})

it('never goes into the future', async () => {
  api.mockResolvedValue(answer(0))
  await showWeek(3)
  expect($weekReview.get().offset).toBe(0)
})

it('keeps the week on screen when a refresh fails', async () => {
  api.mockResolvedValue(answer(4))
  await showWeek(0)
  api.mockRejectedValue(new Error('boom'))
  await refreshWeek()

  expect($weekReview.get()).toMatchObject({ data: { added: 4 }, error: 'boom' })
})
