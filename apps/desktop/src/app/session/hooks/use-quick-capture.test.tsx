import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { $activeGatewayProfile } from '@/store/profile'
import { $busy } from '@/store/session'

import { useQuickCapture } from './use-quick-capture'

const ensure = vi.hoisted(() => vi.fn())
const insert = vi.hoisted(() => vi.fn())

vi.mock('@/store/profile', async original => ({
  ...(await original<object>()),
  ensureGatewayProfile: ensure,
  newSessionInProfile: vi.fn()
}))
vi.mock('@/app/chat/composer/focus', () => ({ requestComposerFocus: vi.fn(), requestComposerInsert: insert }))

let onAsk: (payload: { profile: string; text: string }) => void
const submitText = vi.fn()
const ready = { activeSessionId: null, freshDraftReady: true, gatewayOpen: true, submitText }

beforeEach(() => {
  vi.clearAllMocks()
  ensure.mockResolvedValue(undefined)
  submitText.mockResolvedValue(true)
  $activeGatewayProfile.set('default')
  $busy.set(false)
  window.hermesDesktop = {
    quickCapture: {
      onAsk: (callback: typeof onAsk) => {
        onAsk = callback

        return () => undefined
      }
    }
  } as never
})

afterEach(cleanup)

it('waits for the connection, a new chat and the right profile, then sends once', async () => {
  const { rerender } = renderHook(props => useQuickCapture(props), {
    initialProps: { ...ready, activeSessionId: 'old' as null | string, gatewayOpen: false }
  })

  act(() => onAsk({ profile: 'work', text: 'вопрос' }))
  rerender({ ...ready, activeSessionId: 'old' })
  rerender(ready)
  expect(submitText).not.toHaveBeenCalled()

  act(() => $activeGatewayProfile.set('work'))
  await waitFor(() => expect(submitText).toHaveBeenCalledWith('вопрос', { attachments: [] }))
  rerender({ ...ready })
  expect(submitText).toHaveBeenCalledTimes(1)
})

it('the same question can be asked again', async () => {
  renderHook(() => useQuickCapture(ready))

  for (const times of [1, 2]) {
    act(() => onAsk({ profile: 'default', text: 'ещё раз' }))
    await waitFor(() => expect(submitText).toHaveBeenCalledTimes(times))
  }
})

it('puts the question in the composer when it was not sent', async () => {
  submitText.mockResolvedValue(false)
  renderHook(() => useQuickCapture(ready))
  act(() => onAsk({ profile: 'default', text: 'вопрос' }))

  await waitFor(() => expect(insert).toHaveBeenCalledWith('вопрос', { target: 'main' }))
})

it('puts the question in the composer when the profile does not start', async () => {
  ensure.mockRejectedValue(new Error('no backend'))
  renderHook(() => useQuickCapture(ready))
  act(() => onAsk({ profile: 'work', text: 'вопрос' }))

  await waitFor(() => expect(insert).toHaveBeenCalledWith('вопрос', { target: 'main' }))
  expect(submitText).not.toHaveBeenCalled()
})
