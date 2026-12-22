import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { BlueprintGallery } from './blueprint-gallery'

const field = (name: string, type: string, value: string, options: string[] = []) => ({
  default: value,
  label: `${name}?`,
  name,
  optional: false,
  options,
  type
})

const api = vi.fn()

const blueprint = (deliver: string[]) => ({
  description: 'About',
  fields: [field('topic', 'text', 'AI'), field('time', 'time', '08:00'), field('deliver', 'enum', 'origin', deliver)],
  key: 'digest',
  title: 'Digest'
})

beforeEach(() => {
  api.mockReset()
  window.hermesDesktop = { api } as never
})
afterEach(cleanup)

const open = async (deliver: string[]) => {
  const onCreated = vi.fn()

  api.mockResolvedValueOnce({ blueprints: [blueprint(deliver)] })
  render(<BlueprintGallery onCreated={onCreated} />)
  fireEvent.click(await screen.findByRole('button', { name: /Digest/ }))

  return onCreated
}

it('turns a filled form into a job that keeps its result in the app', async () => {
  const onCreated = await open(['origin', 'local'])

  // No messenger is connected, so there is nothing to choose.
  expect(screen.queryByText('deliver?')).toBeNull()

  fireEvent.change(screen.getByLabelText('topic?'), { target: { value: 'space' } })
  api.mockResolvedValueOnce({ id: 'j1' })
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: 'j1' }))

  expect(api.mock.lastCall?.[0].body).toMatchObject({
    blueprint: 'digest',
    name: 'Digest',
    values: { deliver: 'local', time: '08:00', topic: 'space' }
  })
})

it('asks where to send when a messenger is connected, and never sends an empty field', async () => {
  await open(['origin', 'local', 'telegram'])
  expect(screen.getByText('deliver?')).toBeTruthy()

  fireEvent.change(screen.getByLabelText('topic?'), { target: { value: ' ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  expect(await screen.findByText('Fill in: topic?')).toBeTruthy()
  expect(api).toHaveBeenCalledTimes(1)
})
