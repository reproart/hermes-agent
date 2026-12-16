import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { searchNotesByMeaning } from '@/hermes'
import { useI18n } from '@/i18n'
import { FileText } from '@/lib/icons'
import { $semanticError, $semanticStatus, installSemantic } from '@/store/semantic-search'
import type { SemanticResult } from '@/types/hermes'

const DEBOUNCE_MS = 450

export const snippet = (text: string, max = 220) => {
  const flat = text.replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat
}

export interface SemanticSearchState {
  error: null | string
  loading: boolean
  results: SemanticResult[]
  /** The text the results belong to (so a stale list is never shown for a newer query). */
  settled: string
}

/**
 * Debounced search of a folder by meaning. Idle (no request) while `enabled` is false or the text
 * is empty. A response that arrives after the text changed again is dropped.
 */
export function useSemanticResults(dir: null | string, text: string, enabled: boolean): SemanticSearchState {
  const [state, setState] = useState<SemanticSearchState>({ error: null, loading: false, results: [], settled: '' })

  useEffect(() => {
    const wanted = text.trim()

    if (!enabled || !dir || !wanted) {
      setState({ error: null, loading: false, results: [], settled: '' })

      return
    }

    let live = true
    setState(current => ({ ...current, error: null, loading: true }))

    const timer = setTimeout(() => {
      searchNotesByMeaning(dir, wanted).then(
        response => live && setState({ error: null, loading: false, results: response.results, settled: wanted }),
        (err: unknown) =>
          live &&
          setState({
            error: err instanceof Error ? err.message : String(err),
            loading: false,
            results: [],
            settled: wanted
          })
      )
    }, DEBOUNCE_MS)

    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [dir, enabled, text])

  return state
}

/** Shown instead of results until the local model is installed: what it is, one button, progress. */
export function SemanticSetup() {
  const copy = useI18n().t.directionNotes
  const status = useStore($semanticStatus)
  const error = useStore($semanticError)
  const installing = Boolean(status?.installing)
  const progress = status?.progress

  const percent =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null

  return (
    <div className="mx-auto flex max-w-md flex-col items-start gap-3 pt-8">
      <p className="text-sm text-(--ui-text-secondary)">{copy.semanticSetup}</p>
      {installing ? (
        <div className="grid w-full gap-1.5">
          <p className="text-sm text-(--ui-text-tertiary)">{copy.semanticInstalling(percent)}</p>
          <div className="h-1 w-full overflow-hidden rounded-full bg-(--ui-bg-quaternary)">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent ?? 4}%` }} />
          </div>
        </div>
      ) : (
        <Button disabled={!status} onClick={() => void installSemantic()} size="sm" variant="secondary">
          {copy.semanticInstall(status?.download_mb ?? 530)}
        </Button>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

export function SemanticResultList({
  onOpen,
  results,
  state
}: {
  onOpen: (result: SemanticResult) => void
  results: SemanticResult[]
  state: SemanticSearchState
}) {
  const copy = useI18n().t.directionNotes

  if (state.error) {
    return (
      <p className="pt-4 text-sm text-destructive">
        {copy.semanticFailed} {state.error}
      </p>
    )
  }

  if (state.loading && results.length === 0) {
    return <p className="pt-6 text-sm text-(--ui-text-tertiary)">{copy.semanticSearching}</p>
  }

  if (results.length === 0) {
    return <p className="pt-6 text-sm text-(--ui-text-tertiary)">{copy.semanticNone}</p>
  }

  return (
    <ul className="flex flex-col pt-1">
      {results.map(result => (
        <li key={`${result.path}#${result.section}`}>
          <button
            className="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-(--chrome-action-hover)"
            onClick={() => onOpen(result)}
            title={result.path}
            type="button"
          >
            <FileText className="mt-0.5 size-4 shrink-0 text-(--ui-text-tertiary)" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{result.file}</span>
              {result.section && (
                <span className="block truncate text-[0.6875rem] text-(--ui-text-tertiary)">{result.section}</span>
              )}
              <span className="mt-0.5 line-clamp-2 text-xs text-(--ui-text-secondary)">{snippet(result.text)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
