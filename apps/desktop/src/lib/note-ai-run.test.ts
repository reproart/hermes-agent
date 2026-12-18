import { describe, expect, it, vi } from 'vitest'

import { type NoteAiAnswer, NoteAiRunError, runNoteAi } from './note-ai-run'

const upper = async (chunk: string): Promise<NoteAiAnswer> => ({
  model: 'm1',
  text: chunk.toUpperCase(),
  truncated: false
})

describe('runNoteAi', () => {
  it('processes a short note in one piece', async () => {
    const result = await runNoteAi({ call: upper, text: 'hello\n' })

    expect(result).toEqual({ model: 'm1', pieces: 1, text: 'HELLO\n' })
  })

  it('runs long notes piece by piece, in order, reporting progress, and rebuilds the separators', async () => {
    const text = `# A\n\n${'a '.repeat(100)}\n\n# B\n\n${'b '.repeat(100)}\n`
    const call = vi.fn(upper)
    const progress: Array<[number, number]> = []

    const result = await runNoteAi({ call, maxChars: 260, onProgress: (d, t) => progress.push([d, t]), text })

    expect(call.mock.calls.length).toBeGreaterThan(1)
    expect(result.text).toBe(text.toUpperCase())
    expect(progress[0][0]).toBe(0)
    expect(progress[progress.length - 1]).toEqual([call.mock.calls.length, call.mock.calls.length])
  })

  it('restores the whitespace a model trims from a piece', async () => {
    const trimming = async (chunk: string): Promise<NoteAiAnswer> => ({
      model: 'm',
      text: chunk.trim(),
      truncated: false
    })

    const text = `${'a '.repeat(100)}\n\n${'b '.repeat(100)}\n`

    expect((await runNoteAi({ call: trimming, maxChars: 260, text })).text).toBe(text)
  })

  it('stops between pieces when aborted', async () => {
    const controller = new AbortController()

    const call = vi.fn(async (chunk: string) => {
      controller.abort()

      return upper(chunk)
    })

    const text = `${'a '.repeat(100)}\n\n${'b '.repeat(100)}`

    await expect(runNoteAi({ call, maxChars: 260, signal: controller.signal, text })).rejects.toMatchObject({
      kind: 'aborted'
    })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('reports which piece failed or was cut off', async () => {
    const text = `${'a '.repeat(100)}\n\n${'b '.repeat(100)}`
    let n = 0

    const flaky = async (chunk: string): Promise<NoteAiAnswer> => {
      if (++n === 2) {
        throw new Error('rate limited')
      }

      return upper(chunk)
    }

    await expect(runNoteAi({ call: flaky, maxChars: 260, text })).rejects.toMatchObject({
      kind: 'failed',
      message: 'rate limited',
      piece: 2
    })

    const cut = async (chunk: string): Promise<NoteAiAnswer> => ({ model: 'm', text: chunk, truncated: true })

    await expect(runNoteAi({ call: cut, text: 'x' })).rejects.toBeInstanceOf(NoteAiRunError)
  })

  it('skips whitespace-only pieces without calling the model', async () => {
    const call = vi.fn(upper)

    expect((await runNoteAi({ call, text: '   \n' })).text).toBe('   \n')
    expect(call).not.toHaveBeenCalled()
  })
})
