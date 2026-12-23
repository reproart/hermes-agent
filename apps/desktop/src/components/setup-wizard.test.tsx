import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $notifications, clearNotifications } from '@/store/notifications'
import { $desktopOnboarding } from '@/store/onboarding'
import { $setupStep, considerSetup, finishSetup, startSetup, stepsFor } from '@/store/setup'

import { SetupWizard } from './setup-wizard'

const api = vi.fn()
const answers: Record<string, unknown> = {}
const initial = $desktopOnboarding.get()

const configured = (value: boolean | null) => $desktopOnboarding.set({ ...initial, configured: value })

beforeEach(() => {
  window.localStorage.clear()
  clearNotifications()
  $setupStep.set(null)
  configured(null)
  Object.assign(answers, {
    '/api/backups': { copies: [], default_folder: '/h/backups', folder: null, note_folders: [], weekly: true },
    '/api/model/check': { answer: 'Hello there!', model: 'm', provider: 'p' },
    '/api/model/info': { model: 'deepseek-chat', provider: 'deepseek' },
    '/api/tools/toolsets': [
      { enabled: false, name: 'apple_calendar' },
      { enabled: true, name: 'web' }
    ]
  })
  api.mockReset()
  api.mockImplementation(async ({ path }: { path: string }) => {
    const answer = answers[path.split('?')[0]]

    if (answer instanceof Error) {
      throw answer
    }

    return answer ?? {}
  })
  Object.assign(window, { hermesDesktop: { api, selectPaths: vi.fn(async () => ['/cloud/copies']) } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const show = () =>
  render(
    <MemoryRouter>
      <SetupWizard enabled />
    </MemoryRouter>
  )

const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }))

describe('when the first setup opens', () => {
  it('opens by itself on the first start, and not after it was skipped', () => {
    considerSetup(true)
    expect($setupStep.get()).toBeNull()

    considerSetup(false)
    expect($setupStep.get()).toBe('welcome')

    finishSetup()
    expect($desktopOnboarding.get().firstRunSkipped).toBe(true)
    considerSetup(false)
    expect($setupStep.get()).toBeNull()

    startSetup()
    expect($setupStep.get()).toBe('welcome')
  })

  it('offers once to go on with a setup that was closed half way', () => {
    window.localStorage.setItem('hermes.desktop.setup.v1', '{"step":"notes"}')
    considerSetup(true)
    expect($setupStep.get()).toBeNull()
    expect($notifications.get()).toHaveLength(1)
    clearNotifications()
    considerSetup(true)
    expect($notifications.get()).toHaveLength(0)
  })

  it('leaves out steps that make no sense', () => {
    expect(stepsFor({ agent: false, backup: true, model: false })).toEqual([
      'welcome',
      'model',
      'notes',
      'backup',
      'done'
    ])
  })
})

describe('SetupWizard', () => {
  it('goes from the model to the summary, and says what was set', async () => {
    configured(true)
    startSetup()
    show()
    await waitFor(() => expect(screen.getByText('Step 1 of 7')).toBeTruthy())
    click('Start')
    expect(await screen.findByText('Connected: deepseek · deepseek-chat')).toBeTruthy()
    click('Next')
    click('Ask the model')
    expect(await screen.findByText('Hello there!')).toBeTruthy()
    click('Next')
    expect(screen.getByText('Notes and search')).toBeTruthy()
    click('Next')
    // Only what there is on this computer: no Mail here.
    expect(screen.getAllByRole('switch')).toHaveLength(1)
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({ body: { enabled: true }, path: '/api/tools/toolsets/apple_calendar' })
      )
    )
    click('Next')
    expect(screen.getByText(/same disk/)).toBeTruthy()
    click('Next')
    expect(await screen.findByText('Model: deepseek-chat')).toBeTruthy()
    expect(screen.getByText('For the agent: Calendar')).toBeTruthy()
    expect(screen.queryByText(/^Backups:/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows why the model did not answer, and lets one go on', async () => {
    configured(true)
    answers['/api/model/check'] = new Error('401: invalid api key')
    $setupStep.set('test')
    show()
    click('Ask the model')
    expect((await screen.findByRole('alert')).textContent).toContain('401: invalid api key')
    click('Next')
    expect(screen.getByText('Notes and search')).toBeTruthy()
  })

  it('makes room for the screen that connects a provider, and comes back', async () => {
    configured(false)
    show()
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    click('Start')
    click('Connect a model…')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect($desktopOnboarding.get().manual).toBe(true)
    configured(true)
    expect(await screen.findByText('Connected: deepseek · deepseek-chat')).toBeTruthy()
  })
})
