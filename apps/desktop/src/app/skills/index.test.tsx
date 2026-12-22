import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { notify } from '@/store/notifications'

const getSkills = vi.fn()
const getToolsets = vi.fn()
const toggleSkill = vi.fn()
const toggleSkills = vi.fn()
const toggleToolset = vi.fn()
const getToolsetConfig = vi.fn()
const selectToolsetProvider = vi.fn()

vi.mock('@/hermes', () => ({
  getSkills: () => getSkills(),
  getToolsets: () => getToolsets(),
  toggleSkill: (name: string, enabled: boolean) => toggleSkill(name, enabled),
  toggleSkills: (names: string[], enabled: boolean) => toggleSkills(names, enabled),
  toggleToolset: (name: string, enabled: boolean) => toggleToolset(name, enabled),
  getToolsetConfig: (name: string) => getToolsetConfig(name),
  selectToolsetProvider: (toolset: string, provider: string) => selectToolsetProvider(toolset, provider),
  deleteEnvVar: vi.fn(),
  revealEnvVar: vi.fn(),
  setEnvVar: vi.fn()
}))

// Notifications hit nanostores/timers we don't care about here.
vi.mock('@/store/notifications', () => ({
  notify: vi.fn(),
  notifyError: vi.fn()
}))

function toolset(overrides: Record<string, unknown> = {}) {
  return {
    name: 'web',
    label: 'Web Search',
    description: 'web_search, web_extract',
    enabled: true,
    available: true,
    configured: true,
    tools: ['web_search', 'web_extract'],
    ...overrides
  }
}

function renderSkills(tab = 'toolsets') {
  return import('./index').then(({ SkillsView }) =>
    render(
      <MemoryRouter initialEntries={[`/skills?tab=${tab}`]}>
        <SkillsView />
      </MemoryRouter>
    )
  )
}

beforeEach(() => {
  getSkills.mockResolvedValue([])
  getToolsets.mockResolvedValue([toolset()])
  toggleToolset.mockResolvedValue({ ok: true, name: 'web', enabled: false })
  getToolsetConfig.mockResolvedValue({ has_category: false, active_provider: null, providers: [] })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('SkillsView toolset management', () => {
  it('renders a switch for each toolset and toggles it off', async () => {
    await renderSkills()

    const sw = await screen.findByRole('switch', { name: 'Toggle Web Search toolset' })
    expect(sw.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(sw)

    await waitFor(() => expect(toggleToolset).toHaveBeenCalledWith('web', false))
  })

  it('renders toolset titles without leading emoji', async () => {
    getToolsets.mockResolvedValue([
      toolset({ name: 'cronjob', label: '⏰ Cron Jobs', description: 'cron tools' })
    ])

    await renderSkills()

    expect(await screen.findByText('Cron Jobs')).toBeTruthy()
    expect(screen.queryByText(/⏰/)).toBeNull()
  })

  it('keeps the configured pill alongside the switch', async () => {
    await renderSkills()

    await screen.findByRole('switch', { name: 'Toggle Web Search toolset' })
    expect(screen.getByText('Configured')).toBeTruthy()
  })

  it('expands the provider config panel when the configured pill is clicked', async () => {
    await renderSkills()

    const configureBtn = await screen.findByRole('button', { name: 'Configure Web Search' })
    fireEvent.click(configureBtn)

    await waitFor(() => expect(getToolsetConfig).toHaveBeenCalledWith('web'))
  })
})

describe('SkillsView bulk switches', () => {
  beforeEach(() => {
    getSkills.mockResolvedValue([
      { category: 'apple', description: '', enabled: true, name: 'findmy' },
      { category: 'apple', description: '', enabled: false, name: 'imessage' },
      { category: 'github', description: '', enabled: true, name: 'github-issues' }
    ])
    toggleSkills.mockResolvedValue({ enabled: false, ok: true })
  })

  it('turns everything off, then back to the same selection with undo', async () => {
    await renderSkills('skills')

    const all = await screen.findByRole('switch', { name: 'Turn all on or off: Skills' })
    fireEvent.click(all)
    await waitFor(() => expect(all.getAttribute('aria-checked')).toBe('false'))
    // imessage was already off: undo must not turn it on.
    expect(toggleSkills).toHaveBeenLastCalledWith(['findmy', 'github-issues'], false)

    act(() => vi.mocked(notify).mock.lastCall![0].action!.onClick())
    await waitFor(() => expect(all.getAttribute('aria-checked')).toBe('true'))
    expect(toggleSkills).toHaveBeenLastCalledWith(['findmy', 'github-issues'], true)
  })

  it('switches one category', async () => {
    await renderSkills('skills')

    fireEvent.click(await screen.findByRole('switch', { name: 'Turn all on or off: Apple' }))

    await waitFor(() => expect(toggleSkills).toHaveBeenCalledWith(['findmy'], false))
  })
})
