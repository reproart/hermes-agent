import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SemanticResult, SemanticStatus } from '@/types/hermes'

const searchNotesByMeaning = vi.fn()
const getSemanticStatus = vi.fn()
const installSemanticModel = vi.fn()

vi.mock('@/hermes', () => ({
  getSemanticStatus: () => getSemanticStatus(),
  installSemanticModel: () => installSemanticModel(),
  searchNotesByMeaning: (...args: unknown[]) => searchNotesByMeaning(...args)
}))

const status = (patch: Partial<SemanticStatus> = {}): SemanticStatus => ({
  download_mb: 530,
  error: null,
  installed: false,
  installing: false,
  model: 'potion-multilingual-128M',
  model_dir: '/m',
  progress: null,
  ...patch
})

const result = (file: string, text = 'text'): SemanticResult => ({
  file,
  matched_by: 'meaning',
  path: `/notes/${file}`,
  relevance: 0.5,
  score: 1,
  section: 'A › B',
  text
})

beforeEach(() => {
  getSemanticStatus.mockResolvedValue(status())
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('snippet', () => {
  it('flattens whitespace and cuts long text', async () => {
    const { snippet } = await import('./semantic-results')

    expect(snippet('a\n\n  b')).toBe('a b')
    expect(snippet('x'.repeat(300), 10)).toBe(`${'x'.repeat(10)}…`)
  })
})

describe('useSemanticResults', () => {
  it('stays idle without text or while disabled', async () => {
    const { useSemanticResults } = await import('./semantic-results')

    renderHook(() => useSemanticResults('/notes', '  ', true))
    renderHook(() => useSemanticResults('/notes', 'soup', false))
    await new Promise(resolve => setTimeout(resolve, 600))

    expect(searchNotesByMeaning).not.toHaveBeenCalled()
  })

  it('debounces typing into one request and returns its results', async () => {
    const { useSemanticResults } = await import('./semantic-results')
    searchNotesByMeaning.mockResolvedValue({ results: [result('food.md')] })

    const { rerender, result: hook } = renderHook(({ text }) => useSemanticResults('/notes', text, true), {
      initialProps: { text: 's' }
    })

    rerender({ text: 'so' })
    rerender({ text: 'soup' })

    await waitFor(() => expect(hook.current.results).toHaveLength(1))
    expect(searchNotesByMeaning).toHaveBeenCalledTimes(1)
    expect(searchNotesByMeaning).toHaveBeenCalledWith('/notes', 'soup')
    expect(hook.current.settled).toBe('soup')
  })

  it('drops a response that arrives after the text changed', async () => {
    const { useSemanticResults } = await import('./semantic-results')
    let resolveFirst: (value: unknown) => void = () => undefined
    searchNotesByMeaning.mockImplementationOnce(() => new Promise(resolve => (resolveFirst = resolve)))
    searchNotesByMeaning.mockResolvedValueOnce({ results: [result('new.md')] })

    const { rerender, result: hook } = renderHook(({ text }) => useSemanticResults('/notes', text, true), {
      initialProps: { text: 'first' }
    })

    await waitFor(() => expect(searchNotesByMeaning).toHaveBeenCalledTimes(1))
    rerender({ text: 'second' })
    await waitFor(() => expect(hook.current.results.map(r => r.file)).toEqual(['new.md']))

    await act(async () => resolveFirst({ results: [result('stale.md')] }))

    expect(hook.current.results.map(r => r.file)).toEqual(['new.md'])
  })

  it('reports a failed search', async () => {
    const { useSemanticResults } = await import('./semantic-results')
    searchNotesByMeaning.mockRejectedValue(new Error('boom'))

    const { result: hook } = renderHook(() => useSemanticResults('/notes', 'x', true))

    await waitFor(() => expect(hook.current.error).toBe('boom'))
  })
})

describe('SemanticSetup', () => {
  it('starts the download and shows its progress', async () => {
    const { refreshSemanticStatus } = await import('@/store/semantic-search')
    const { SemanticSetup } = await import('./semantic-results')

    await refreshSemanticStatus()
    installSemanticModel.mockResolvedValue(
      status({ installing: true, progress: { done: 50, file: 'model.safetensors', total: 200 } })
    )
    render(<SemanticSetup />)

    fireEvent.click(await screen.findByRole('button', { name: /Install the model \(~530 MB\)/ }))

    expect(await screen.findByText('Downloading the model… 25%')).toBeTruthy()
    expect(installSemanticModel).toHaveBeenCalledTimes(1)
  })
})

describe('SemanticResultList', () => {
  it('opens a result and says so when nothing is relevant', async () => {
    const { SemanticResultList } = await import('./semantic-results')
    const onOpen = vi.fn()
    const state = { error: null, loading: false, results: [result('food.md', 'Cook soup')], settled: 'soup' }

    const { rerender } = render(<SemanticResultList onOpen={onOpen} results={state.results} state={state} />)
    fireEvent.click(screen.getByText('food.md'))
    expect(onOpen).toHaveBeenCalledWith(state.results[0])

    rerender(<SemanticResultList onOpen={onOpen} results={[]} state={{ ...state, results: [] }} />)
    expect(screen.getByText('Nothing relevant found.')).toBeTruthy()
  })
})
