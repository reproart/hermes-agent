import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { BackgroundBudget, parseLimit } from './background-budget'

afterEach(cleanup)

const budget = { limit_usd: 1, reached: false, spent_usd: 0.4, unpriced_runs: 0 }

it('reads amounts the way people type them', () => {
  expect(['1,5', '$2', ' .5 ', '', '0'].map(parseLimit)).toEqual([1.5, 2, 0.5, null, null])
  expect(['lots', '-1', '1.2.3'].map(parseLimit)).toEqual([undefined, undefined, undefined])
})

it('saves a new limit and reloads the numbers', async () => {
  const api = vi.fn(async () => budget)
  const onChange = vi.fn()

  window.hermesDesktop = { api } as never
  render(<BackgroundBudget budget={budget} onChange={onChange} />)
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })

  expect(save.disabled).toBe(true)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '2,5' } })
  fireEvent.click(save)

  await waitFor(() => expect(onChange).toHaveBeenCalled())
  expect(api).toHaveBeenCalledWith(expect.objectContaining({ body: { limit_usd: 2.5 }, method: 'PUT' }))
})

it('says when runs are on hold and when a price is not known', () => {
  render(<BackgroundBudget budget={{ ...budget, reached: true, unpriced_runs: 2 }} onChange={vi.fn()} />)

  expect(screen.getByRole('status').textContent).toMatch(/on hold/)
  expect(screen.getByText(/2 runs/)).toBeTruthy()
})
