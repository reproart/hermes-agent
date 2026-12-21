import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LocalApiState } from '@/types/hermes'

const getLocalApi = vi.fn()
const setLocalApi = vi.fn()
const applyLocalApi = vi.fn()

vi.mock('@/hermes', () => ({
  applyLocalApi: () => applyLocalApi(),
  getLocalApi: () => getLocalApi(),
  setLocalApi: (input: unknown) => setLocalApi(input)
}))

vi.mock('@/store/notifications', () => ({ notify: vi.fn(), notifyError: vi.fn() }))

const state = (patch: Partial<LocalApiState> = {}): LocalApiState => ({
  debug_endpoint: false,
  default_port: 8642,
  discovery_file: '/h/.hermes/api.json',
  docs: 'https://example.test/docs',
  enabled: false,
  gateway_running: false,
  host: '127.0.0.1',
  listening: false,
  loopback_only: true,
  port: 8642,
  token: '',
  url: 'http://127.0.0.1:8642',
  ...patch
})

beforeEach(() => {
  getLocalApi.mockResolvedValue(state())
  applyLocalApi.mockResolvedValue({ name: 'gateway-start', ok: true, pid: 1 })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function open() {
  const { LocalApiSettings } = await import('./local-api-settings')

  render(<LocalApiSettings />)

  return screen.findByText('Local API')
}

describe('LocalApiSettings', () => {
  it('is off by default and shows neither token nor example', async () => {
    await open()

    expect(await screen.findByText('OFF')).toBeTruthy()
    expect(screen.queryByText('Token')).toBeNull()
    expect(screen.queryByText('Example')).toBeNull()
  })

  it('turning it on enables it, starts the gateway, and waits until it answers', async () => {
    setLocalApi.mockResolvedValue(state({ enabled: true, token: 'tok-123' }))
    await open()

    fireEvent.click(await screen.findByRole('switch'))

    await waitFor(() => expect(setLocalApi).toHaveBeenCalledWith({ enabled: true }))
    await waitFor(() => expect(applyLocalApi).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('STARTING…')).toBeTruthy()

    getLocalApi.mockResolvedValue(state({ enabled: true, gateway_running: true, listening: true, token: 'tok-123' }))

    expect(await screen.findByText('LISTENING ON http://127.0.0.1:8642', {}, { timeout: 4000 })).toBeTruthy()
  })

  it('shows the token (hidden until revealed), the discovery file and a ready-to-paste example', async () => {
    getLocalApi.mockResolvedValue(state({ enabled: true, listening: true, token: 'tok-123' }))
    await open()

    const input = (await screen.findByDisplayValue('tok-123')) as HTMLInputElement

    expect(input.type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(input.type).toBe('text')
    expect(screen.getByText('/h/.hermes/api.json')).toBeTruthy()
    expect(screen.getByText(/curl -s http:\/\/127\.0\.0\.1:8642\/v1\/tasks/)).toBeTruthy()
    expect(screen.getByText(/Bearer tok-123/)).toBeTruthy()
  })

  it('a new token needs confirmation and then asks for a gateway restart instead of doing it silently', async () => {
    getLocalApi.mockResolvedValue(state({ enabled: true, listening: true, token: 'old' }))
    setLocalApi.mockResolvedValue(state({ enabled: true, listening: true, token: 'new' }))
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await open()

    fireEvent.click(await screen.findByRole('button', { name: 'New token' }))
    expect(setLocalApi).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'New token' }))
    await waitFor(() => expect(setLocalApi).toHaveBeenCalledWith({ rotate_token: true }))
    expect(await screen.findByText('Changes take effect after the gateway restarts.')).toBeTruthy()
    expect(applyLocalApi).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Restart gateway' }))
    await waitFor(() => expect(applyLocalApi).toHaveBeenCalledTimes(1))
  })

  it('applies a changed port only when it is a valid, different one', async () => {
    getLocalApi.mockResolvedValue(state({ enabled: true, listening: true, token: 't' }))
    setLocalApi.mockResolvedValue(state({ enabled: true, listening: true, port: 47831, token: 't' }))
    await open()

    const apply = (await screen.findByRole('button', { name: 'Apply' })) as HTMLButtonElement
    const port = screen.getByDisplayValue('8642')

    expect(apply.disabled).toBe(true)
    fireEvent.change(port, { target: { value: '80' } })
    expect(apply.disabled).toBe(true) // below 1024
    fireEvent.change(port, { target: { value: '47831' } })
    expect(apply.disabled).toBe(false)

    fireEvent.click(apply)
    await waitFor(() => expect(setLocalApi).toHaveBeenCalledWith({ port: 47831 }))
    await waitFor(() => expect(applyLocalApi).toHaveBeenCalled())
  })

  it('the developer endpoint is a separate switch that needs a gateway restart and shows its own example', async () => {
    getLocalApi.mockResolvedValue(state({ enabled: true, listening: true, token: 'tok-9' }))
    setLocalApi.mockResolvedValue(state({ debug_endpoint: true, enabled: true, listening: true, token: 'tok-9' }))
    await open()

    expect(screen.queryByText('Developer endpoint example')).toBeNull()

    const switches = await screen.findAllByRole('switch')

    fireEvent.click(switches[switches.length - 1])

    await waitFor(() => expect(setLocalApi).toHaveBeenCalledWith({ debug_endpoint: true }))
    expect(applyLocalApi).not.toHaveBeenCalled()
    expect(await screen.findByText('Changes take effect after the gateway restarts.')).toBeTruthy()
    expect(screen.getByText('Developer endpoint example')).toBeTruthy()
    expect(screen.getByText(/v1\/debug\/last-request\?view=summary/)).toBeTruthy()
  })

  it('says so when it is on but the gateway is not running, and warns about a network bind', async () => {
    getLocalApi.mockResolvedValue(state({ enabled: true, host: '0.0.0.0', loopback_only: false, token: 't' }))
    await open()

    expect(await screen.findByText('ON, BUT THE GATEWAY IS NOT RUNNING')).toBeTruthy()
    expect(screen.getByText(/listen beyond this computer/)).toBeTruthy()
  })
})
