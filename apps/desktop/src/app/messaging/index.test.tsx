import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

import type { MessagingPlatformInfo } from '@/types/hermes'

import { MessagingView } from './index'

afterEach(cleanup)

const platform = (id: string, over: Partial<MessagingPlatformInfo> = {}) =>
  ({
    configured: false,
    enabled: false,
    env_vars: [],
    id,
    name: id,
    state: 'disabled',
    ...over
  }) as MessagingPlatformInfo

const show = async (platforms: MessagingPlatformInfo[], path = '/') => {
  window.hermesDesktop = { api: vi.fn(async () => ({ platforms })) } as never
  render(
    <MemoryRouter initialEntries={[path]}>
      <MessagingView />
    </MemoryRouter>
  )
  await screen.findAllByRole('heading')
}

const row = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name}`) })
const platforms = [platform('Discord'), platform('Telegram', { configured: true, enabled: true }), platform('Slack')]

it('lists the platforms in use and keeps the rest behind one button', async () => {
  await show(platforms)
  expect(screen.getByRole('heading', { name: 'Telegram' })).toBeTruthy()
  expect([row('Telegram'), row('Discord')].map(Boolean)).toEqual([true, false])

  fireEvent.click(screen.getByRole('button', { name: 'Add another (2)' }))
  expect(row('Discord')).toBeTruthy()
})

it('finds a platform that is not in use', async () => {
  await show(platforms)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'sla' } })
  expect(row('Slack')).toBeTruthy()
})

it('shows everything until something is set up, and the platform a link points at', async () => {
  await show([platform('Discord'), platform('Slack')])
  expect(row('Slack')).toBeTruthy()
  cleanup()

  await show(platforms, '/?platform=Slack')
  expect(row('Slack')).toBeTruthy()
})
