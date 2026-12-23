import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { FileText, Loader2, Trash2 } from '@/lib/icons'
import { $documents, addDocumentFolders, loadDocuments, removeDocumentFolder } from '@/store/documents'
import { notifyError } from '@/store/notifications'
import { $semanticStatus, refreshSemanticStatus } from '@/store/semantic-search'

import { SemanticSetup } from '../notes/semantic-results'

/** Which folders are searched, how far reading them is, and which files could not be read. */
export function DocumentsPanel() {
  const { t } = useI18n()
  const d = t.globalSearch.documents
  const status = useStore($documents)
  const installed = useStore($semanticStatus)?.installed
  const [busy, setBusy] = useState(false)

  const run = async (work: () => Promise<void>) => {
    setBusy(true)

    try {
      await work()
    } catch (err) {
      const code = String(err).match(/"code"\s*:\s*"(\w+)"/)?.[1]

      notifyError(code && d.errors[code] ? new Error(d.errors[code]) : err, d.failed)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void refreshSemanticStatus()
  }, [])

  // Also once the model has been installed: only then is there something to read with.
  useEffect(() => {
    void loadDocuments().catch(err => notifyError(err, d.failed))
  }, [d.failed, installed])

  if (!status) {
    return null
  }

  const left = [
    status.empty ? d.empty(status.empty) : '',
    status.cloud ? d.cloud(status.cloud) : '',
    status.pdf_error ? d.pdfReader : ''
  ].filter(Boolean)

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-(--ui-text-secondary)">{d.intro}</p>
      {installed === false && <SemanticSetup />}

      <ul className="flex flex-col divide-y divide-(--ui-stroke-tertiary)">
        {status.folders.map(folder => (
          <li className="flex items-center gap-2 py-1.5" key={folder.path}>
            <FileText className="size-4 shrink-0 text-(--ui-text-tertiary)" />
            <span className="min-w-0 flex-1 font-mono text-xs wrap-anywhere">
              {folder.path}
              {folder.missing && <span className="block font-sans text-destructive">{d.missing}</span>}
            </span>
            <Button
              aria-label={d.remove(folder.path)}
              disabled={busy}
              onClick={() => void run(() => removeDocumentFolder(folder.path))}
              size="icon-xs"
              title={d.remove(folder.path)}
              variant="ghost"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </li>
        ))}
        {status.note_folders.map(folder => (
          <li className="flex items-center gap-2 py-1.5 text-(--ui-text-tertiary)" key={folder}>
            <FileText className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 font-mono text-xs wrap-anywhere">
              {folder}
              <span className="block font-sans">{d.fromNotes}</span>
            </span>
          </li>
        ))}
      </ul>
      <Button
        className="self-start"
        disabled={busy}
        onClick={() => void run(() => addDocumentFolders(d.add))}
        size="sm"
        variant="outline"
      >
        {d.add}
      </Button>

      {status.installed && (status.running || status.ready + status.waiting > 0) && (
        <p className="flex items-center gap-1.5" role="status">
          {status.running && <Loader2 className="size-3.5 animate-spin text-(--ui-text-tertiary)" />}
          {status.waiting
            ? d.progress(status.ready, status.waiting)
            : status.running
              ? d.looking
              : d.ready(status.ready)}
        </p>
      )}
      {left.map(text => (
        <p className="text-xs text-(--ui-text-tertiary)" key={text}>
          {text}
        </p>
      ))}
      {status.problems.length > 0 && (
        <details className="text-xs text-(--ui-text-tertiary)">
          <summary className="cursor-pointer">{d.problems(status.problems.length)}</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {status.problems.map(problem => (
              <li className="wrap-anywhere" key={problem.path}>
                <span className="font-mono">{problem.path}</span> — {problem.state === 'big' ? d.big : problem.error}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
