import { chunkNote, DEFAULT_CHUNK_CHARS } from '@/lib/note-chunks'

/**
 * Runs a model command over a note piece by piece. A long note is cut at headings and paragraphs
 * (see `chunkNote`) and the pieces go one after another, so no answer is cut off by the output
 * limit and the UI can show "2/4" and a Stop button. The pieces' own leading and trailing
 * whitespace is restored on each answer, so the separators between pieces survive exactly.
 */

export interface NoteAiAnswer {
  model: string
  text: string
  truncated: boolean
}

export interface NoteAiRunOptions {
  call: (chunk: string) => Promise<NoteAiAnswer>
  maxChars?: number
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
  text: string
}

export interface NoteAiRunResult {
  model: string
  pieces: number
  text: string
}

export class NoteAiRunError extends Error {
  readonly kind: 'aborted' | 'failed' | 'truncated'
  /** 1-based piece that failed. */
  readonly piece: number

  constructor(kind: 'aborted' | 'failed' | 'truncated', piece: number, message: string) {
    super(message)
    this.kind = kind
    this.piece = piece
  }
}

const edges = (text: string) => ({ lead: /^\s*/.exec(text)?.[0] ?? '', trail: /\s*$/.exec(text)?.[0] ?? '' })

export async function runNoteAi({
  call,
  maxChars = DEFAULT_CHUNK_CHARS,
  onProgress,
  signal,
  text
}: NoteAiRunOptions): Promise<NoteAiRunResult> {
  const chunks = chunkNote(text, maxChars)
  const out: string[] = []
  let model = ''

  onProgress?.(0, chunks.length)

  for (const [index, chunk] of chunks.entries()) {
    if (signal?.aborted) {
      throw new NoteAiRunError('aborted', index + 1, 'Stopped')
    }

    if (!chunk.text.trim()) {
      out.push(chunk.text)
      onProgress?.(index + 1, chunks.length)

      continue
    }

    let answer: NoteAiAnswer

    try {
      answer = await call(chunk.text)
    } catch (err) {
      throw new NoteAiRunError('failed', index + 1, err instanceof Error ? err.message : String(err))
    }

    if (signal?.aborted) {
      throw new NoteAiRunError('aborted', index + 1, 'Stopped')
    }

    if (answer.truncated) {
      throw new NoteAiRunError('truncated', index + 1, 'The model stopped before finishing this part.')
    }

    const { lead, trail } = edges(chunk.text)

    out.push(`${lead}${answer.text.trim()}${trail}`)
    model = answer.model || model
    onProgress?.(index + 1, chunks.length)
  }

  return { model, pieces: chunks.length, text: out.join('') }
}
