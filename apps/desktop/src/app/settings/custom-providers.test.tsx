import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CustomProvider } from '@/types/hermes'

const listCustomProviders = vi.fn()
const saveCustomProvider = vi.fn()
const deleteCustomProvider = vi.fn()
const validateProviderCredential = vi.fn()

vi.mock('@/hermes', () => ({
  deleteCustomProvider: (name: string) => deleteCustomProvider(name),
  listCustomProviders: () => listCustomProviders(),
  saveCustomProvider: (input: unknown) => saveCustomProvider(input),
  validateProviderCredential: (...args: unknown[]) => validateProviderCredential(...args)
}))

vi.mock('@/store/notifications', () => ({ notify: vi.fn(), notifyError: vi.fn() }))

const row = (name: string, patch: Partial<CustomProvider> = {}): CustomProvider => ({
  api_mode: '',
  base_url: 'https://api.openai.com/v1',
  has_key: true,
  key_env: `CUSTOM_PROVIDER_${name.toUpperCase()}_API_KEY`,
  key_source: 'env',
  models: [],
  name,
  redacted_key: 'sk-…1234',
  slug: `custom:${name.toLowerCase()}`,
  ...patch
})

beforeEach(() => {
  listCustomProviders.mockResolvedValue({ providers: [row('Work'), row('Personal')] })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function renderSection() {
  const { CustomProvidersSection } = await import('./custom-providers')

  return render(<CustomProvidersSection />)
}

describe('CustomProvidersSection', () => {
  it('lists several providers, even on the same base URL', async () => {
    await renderSection()

    expect(await screen.findByText('Work')).toBeTruthy()
    expect(screen.getByText('Personal')).toBeTruthy()
    expect(screen.getAllByText('https://api.openai.com/v1')).toHaveLength(2)
  })

  it('adds a provider as a new entry with its key', async () => {
    saveCustomProvider.mockResolvedValue({
      ok: true,
      providers: [row('Work'), row('Personal'), row('Third')],
      slug: 'custom:third'
    })
    await renderSection()

    fireEvent.click(await screen.findByRole('button', { name: /Add provider/ }))
    fireEvent.change(screen.getByPlaceholderText('For example: Work OpenAI'), { target: { value: 'Third' } })
    fireEvent.change(screen.getByPlaceholderText('https://api.example.com/v1'), {
      target: { value: 'https://x.test/v1' }
    })
    fireEvent.change(screen.getByPlaceholderText('Paste API key'), { target: { value: 'sk-new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(saveCustomProvider).toHaveBeenCalledWith({
        apiKey: 'sk-new',
        baseUrl: 'https://x.test/v1',
        create: true,
        models: undefined,
        name: 'Third'
      })
    )
    expect(await screen.findByText('Third')).toBeTruthy()
  })

  it('editing keeps the saved key unless a new one is typed, and the name cannot change', async () => {
    saveCustomProvider.mockResolvedValue({ ok: true, providers: [row('Work')], slug: 'custom:work' })
    await renderSection()

    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0])

    expect((screen.getByDisplayValue('Work') as HTMLInputElement).disabled).toBe(true)
    fireEvent.change(screen.getByDisplayValue('https://api.openai.com/v1'), { target: { value: 'https://y.test/v1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(saveCustomProvider).toHaveBeenCalledWith({
        apiKey: undefined,
        baseUrl: 'https://y.test/v1',
        create: false,
        models: [],
        name: 'Work'
      })
    )
  })

  it('does not save without a name and a URL', async () => {
    await renderSection()

    fireEvent.click(await screen.findByRole('button', { name: /Add provider/ }))

    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('fills the models from the endpoint when asked', async () => {
    validateProviderCredential.mockResolvedValue({ models: ['m1', 'm2'], ok: true, reachable: true, message: '' })
    await renderSection()

    fireEvent.click(await screen.findByRole('button', { name: /Add provider/ }))
    fireEvent.change(screen.getByPlaceholderText('https://api.example.com/v1'), {
      target: { value: 'https://x.test/v1' }
    })
    fireEvent.change(screen.getByPlaceholderText('Paste API key'), { target: { value: 'sk-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Detect models' }))

    await waitFor(() =>
      expect(validateProviderCredential).toHaveBeenCalledWith('OPENAI_BASE_URL', 'https://x.test/v1', 'sk-1')
    )
    expect(((await screen.findByDisplayValue(/m1/)) as HTMLTextAreaElement).value).toBe('m1\nm2')
  })

  it('deletes after confirmation', async () => {
    deleteCustomProvider.mockResolvedValue({ ok: true, providers: [row('Personal')] })
    await renderSection()

    fireEvent.click((await screen.findAllByRole('button', { name: 'Delete' }))[0])

    await waitFor(() => expect(deleteCustomProvider).toHaveBeenCalledWith('Work'))
    await waitFor(() => expect(screen.queryByText('Work')).toBeNull())
  })
})
