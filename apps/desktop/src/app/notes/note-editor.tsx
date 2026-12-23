import { useStore } from '@nanostores/react'
import { type KeyboardEvent, useCallback, useDeferredValue, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import type { HermesNoteFile } from '@/global'
import { runNoteAiCommand } from '@/hermes'
import { useI18n } from '@/i18n'
import { NoteAiRunError, runNoteAi } from '@/lib/note-ai-run'
import { modelAuthor } from '@/lib/note-authors'
import { fenceBlock, prefixLines, type TextEdit, toggleHeading, toggleWrap } from '@/lib/note-edit-ops'
import { checkNoteEdit } from '@/lib/note-guard'
import { cn } from '@/lib/utils'
import { $noteCommands, deleteNoteCommand, saveNoteCommand } from '@/store/note-commands'
import { notifyError } from '@/store/notifications'

import { NoteAiPanel, type NoteAiReview } from './note-ai-panel'
import { NoteBlocksPreview } from './note-blocks-preview'
import { NoteLinkSuggestions, useLinkSuggestions } from './note-link-suggestions'
import { useScrollSync } from './note-scroll-sync'

const SYNC_KEY = 'hermes:notes:sync-scroll'

const readSync = () => {
  try {
    return window.localStorage.getItem(SYNC_KEY) !== '0'
  } catch {
    return true
  }
}

/** Replace a range through the browser's insert command, so Ctrl/⌘Z undoes it like typing. */
function applyEdit(textarea: HTMLTextAreaElement, edit: TextEdit) {
  textarea.focus()
  textarea.setSelectionRange(edit.start, edit.end)

  if (typeof document.execCommand !== 'function' || !document.execCommand('insertText', false, edit.text)) {
    textarea.setRangeText(edit.text, edit.start, edit.end, 'end')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  textarea.setSelectionRange(edit.selectStart, edit.selectEnd)
}

type Command = { command?: string; instruction?: string; label: string }

/**
 * Editor for one note: a textarea next to a live preview that scrolls in step with it, a small
 * Markdown toolbar, and model commands (spelling, style, structure, auto-format, your own) that
 * propose a change as a diff to accept or reject. Saves to the file (⌘S), refusing to overwrite
 * a file that changed on disk without asking.
 */
export function NoteEditor({
  file,
  notes = [],
  onClose,
  onSaved
}: {
  file: HermesNoteFile
  /** Offered while a [[link]] is being typed. */
  notes?: HermesNoteFile[]
  onClose: () => void
  onSaved: () => void
}) {
  const copy = useI18n().t.directionNotes.editor
  const commands = useStore($noteCommands)
  const [loaded, setLoaded] = useState<null | { eol: 'crlf' | 'lf'; mtimeMs: number; text: string }>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [showPreview, setShowPreview] = useState(true)
  const [sync, setSync] = useState(readSync)
  const [review, setReview] = useState<NoteAiReview | null>(null)
  const [custom, setCustom] = useState<null | { instruction: string; name: string }>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const rangeRef = useRef<[number, number]>([0, 0])
  /** The text before and after each accepted edit of the model since the last save: whose is what. */
  const stepsRef = useRef<{ text: string; who: null | string }[]>([])
  const previewText = useDeferredValue(text)
  const dirty = loaded !== null && text !== loaded.text
  const paneOpen = showPreview || review !== null

  useEffect(() => {
    let live = true

    window.hermesDesktop.notes.read(file.path).then(
      result => {
        if (live) {
          setLoaded(result)
          setText(result.text)
        }
      },
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err))
    )

    return () => {
      live = false
      abortRef.current?.abort()
    }
  }, [file.path])

  const suggestions = useLinkSuggestions({ editorRef, file, insert: applyEdit, notes })

  const { onEditorScroll, onPreviewScroll } = useScrollSync({
    editorRef,
    enabled: sync && showPreview && review === null,
    previewRef,
    text: previewText
  })

  const toggleSync = () =>
    setSync(on => {
      try {
        window.localStorage.setItem(SYNC_KEY, on ? '0' : '1')
      } catch {
        // Not persisted; still applies for this run.
      }

      return !on
    })

  const save = useCallback(async () => {
    if (!loaded || saving || !dirty) {
      return
    }

    setSaving(true)

    try {
      const steps = stepsRef.current
      let result = await window.hermesDesktop.notes.write(file.path, text, loaded.mtimeMs, loaded.eol, steps)

      if (result.conflict) {
        if (!window.confirm(copy.conflict)) {
          return
        }

        result = await window.hermesDesktop.notes.write(file.path, text, result.mtimeMs, loaded.eol, steps)
      }

      if (result.ok) {
        stepsRef.current = stepsRef.current.slice(steps.length)
        setLoaded({ ...loaded, mtimeMs: result.mtimeMs, text })
        onSaved()
      }
    } catch (err) {
      notifyError(err, copy.saveFailed)
    } finally {
      setSaving(false)
    }
  }, [copy.conflict, copy.saveFailed, dirty, file.path, loaded, onSaved, saving, text])

  const close = () => {
    if (dirty && !window.confirm(copy.unsavedConfirm)) {
      return
    }

    abortRef.current?.abort()
    onClose()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      void save()
    }
  }

  const edit = (make: (value: string, from: number, to: number) => TextEdit) => {
    const area = editorRef.current

    if (area && !review) {
      applyEdit(area, make(area.value, area.selectionStart, area.selectionEnd))
    }
  }

  const run = async ({ command, instruction, label }: Command) => {
    const area = editorRef.current

    if (!area || review?.status === 'running') {
      return
    }

    const selection = area.selectionEnd > area.selectionStart
    const range: [number, number] = selection ? [area.selectionStart, area.selectionEnd] : [0, text.length]
    const original = text.slice(range[0], range[1])

    if (!original.trim()) {
      return
    }

    rangeRef.current = range
    abortRef.current?.abort()

    const controller = new AbortController()

    abortRef.current = controller

    const base = { command: label, model: '', original, result: '', selection, warnings: [] }

    setReview({ ...base, progress: { done: 0, total: 1 }, status: 'running' })

    try {
      const outcome = await runNoteAi({
        call: chunk => runNoteAiCommand({ command, instruction, text: chunk }),
        onProgress: (done, total) =>
          setReview(current =>
            current && current.status === 'running' ? { ...current, progress: { done, total } } : current
          ),
        signal: controller.signal,
        text: original
      })

      setReview({
        ...base,
        model: outcome.model,
        progress: null,
        result: outcome.text,
        status: 'review',
        warnings: checkNoteEdit(original, outcome.text)
      })
    } catch (err) {
      if (err instanceof NoteAiRunError && err.kind === 'aborted') {
        setReview(null)

        return
      }

      const truncated = err instanceof NoteAiRunError && err.kind === 'truncated'

      setReview({
        ...base,
        error: truncated ? copy.truncated : `${copy.failed} ${err instanceof Error ? err.message : String(err)}`,
        progress: null,
        status: 'error'
      })
    }
  }

  const accept = () => {
    const area = editorRef.current

    if (!area || review?.status !== 'review') {
      return
    }

    const [from, to] = rangeRef.current
    const { model, result } = review
    const before = area.value

    stepsRef.current = [
      ...stepsRef.current,
      { text: before, who: null },
      { text: before.slice(0, from) + result + before.slice(to), who: modelAuthor(model) }
    ]
    setReview(null)
    // The textarea is read-only while a review is open; wait for it to be editable again.
    requestAnimationFrame(() => {
      applyEdit(area, { end: to, selectEnd: from + result.length, selectStart: from, start: from, text: result })
    })
  }

  const reject = () => {
    abortRef.current?.abort()
    setReview(null)
  }

  const stop = () => abortRef.current?.abort()

  const runCustom = () => {
    if (custom?.instruction.trim()) {
      void run({ instruction: custom.instruction.trim(), label: custom.name.trim() || copy.customInstruction })
    }
  }

  if (error) {
    return (
      <aside className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 py-4">
        <p className="text-sm text-destructive">
          {copy.readFailed} {error}
        </p>
        <div>
          <Button onClick={onClose} size="xs" variant="secondary">
            {copy.done}
          </Button>
        </div>
      </aside>
    )
  }

  const running = review?.status === 'running'

  return (
    <aside className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <header className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {file.name}
          {dirty && (
            <span aria-label={copy.unsaved} className="ml-1.5 text-primary" title={copy.unsaved}>
              ●
            </span>
          )}
        </h2>
        <Button
          aria-label={copy.syncScroll}
          aria-pressed={sync}
          className={cn(sync ? 'text-primary' : 'text-(--ui-text-tertiary)')}
          onClick={toggleSync}
          size="icon-xs"
          title={copy.syncScroll}
          variant="ghost"
        >
          <Codicon name="link" size="0.875rem" />
        </Button>
        <Button
          aria-label={showPreview ? copy.hidePreview : copy.showPreview}
          aria-pressed={showPreview}
          className={cn(showPreview ? 'text-primary' : 'text-(--ui-text-tertiary)')}
          onClick={() => setShowPreview(on => !on)}
          size="icon-xs"
          title={showPreview ? copy.hidePreview : copy.showPreview}
          variant="ghost"
        >
          <Codicon name="open-preview" size="0.875rem" />
        </Button>
        <Button disabled={!dirty || saving} onClick={() => void save()} size="xs" variant="secondary">
          {copy.save}
        </Button>
        <Button onClick={close} size="xs" variant="ghost">
          {copy.done}
        </Button>
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-y border-(--ui-stroke-tertiary) px-3 py-1">
        {(
          [
            ['heading', copy.heading, 'text-size', () => edit((t, a, b) => toggleHeading(t, a, b))],
            ['bold', copy.bold, 'bold', () => edit((t, a, b) => toggleWrap(t, a, b, '**'))],
            ['italic', copy.italic, 'italic', () => edit((t, a, b) => toggleWrap(t, a, b, '*'))],
            ['list', copy.list, 'list-unordered', () => edit((t, a, b) => prefixLines(t, a, b, '- '))],
            ['code', copy.codeBlock, 'code', () => edit((t, a, b) => fenceBlock(t, a, b))]
          ] as const
        ).map(([id, label, icon, action]) => (
          <Button
            aria-label={label}
            className="text-(--ui-text-secondary)"
            disabled={Boolean(review)}
            key={id}
            onClick={action}
            size="icon-xs"
            title={label}
            variant="ghost"
          >
            <Codicon name={icon} size="0.875rem" />
          </Button>
        ))}
        <Button
          aria-label={copy.autoformat}
          className="text-(--ui-text-secondary)"
          disabled={running || !loaded}
          onClick={() => void run({ command: 'autoformat', label: copy.autoformat })}
          size="icon-xs"
          title={copy.autoformat}
          variant="ghost"
        >
          <Codicon name="wand" size="0.875rem" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="ml-1 text-(--ui-text-secondary)" disabled={running || !loaded} size="xs" variant="ghost">
              <Codicon name="sparkle" size="0.875rem" />
              {copy.aiMenu}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuItem onSelect={() => void run({ command: 'check_spelling', label: copy.checkSpelling })}>
              {copy.checkSpelling}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void run({ command: 'improve_style', label: copy.improveStyle })}>
              {copy.improveStyle}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void run({ command: 'structure', label: copy.structure })}>
              {copy.structure}
            </DropdownMenuItem>
            {commands.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[0.6875rem] text-(--ui-text-tertiary)">
                  {copy.yourCommands}
                </DropdownMenuLabel>
                {commands.map(item => (
                  <DropdownMenuItem
                    key={item.id}
                    onSelect={() => void run({ instruction: item.instruction, label: item.name })}
                    title={item.instruction}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <button
                      aria-label={copy.deleteCommand}
                      className="shrink-0 text-(--ui-text-tertiary) hover:text-destructive"
                      onClick={event => {
                        event.stopPropagation()
                        deleteNoteCommand(item.id)
                      }}
                      onPointerDown={event => event.stopPropagation()}
                      title={copy.deleteCommand}
                      type="button"
                    >
                      <Codicon name="trash" size="0.75rem" />
                    </button>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setCustom(current => current ?? { instruction: '', name: '' })}>
              {copy.customInstruction}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {custom && (
        <div className="grid shrink-0 gap-2 border-b border-(--ui-stroke-tertiary) px-4 py-2">
          <Input
            autoFocus
            onChange={event => setCustom({ ...custom, instruction: event.target.value })}
            onKeyDown={event => event.key === 'Enter' && runCustom()}
            placeholder={copy.customPlaceholder}
            value={custom.instruction}
          />
          <div className="flex items-center gap-2">
            <Input
              className="max-w-48"
              onChange={event => setCustom({ ...custom, name: event.target.value })}
              placeholder={copy.commandName}
              value={custom.name}
            />
            <Button
              disabled={!custom.instruction.trim() || !custom.name.trim()}
              onClick={() => {
                if (saveNoteCommand(custom.name, custom.instruction)) {
                  setCustom({ instruction: custom.instruction, name: '' })
                }
              }}
              size="xs"
              variant="ghost"
            >
              {copy.saveAsCommand}
            </Button>
            <span className="flex-1" />
            <Button onClick={() => setCustom(null)} size="xs" variant="ghost">
              ✕
            </Button>
            <Button disabled={!custom.instruction.trim() || running} onClick={runCustom} size="xs">
              {copy.run}
            </Button>
          </div>
        </div>
      )}

      {!review && <NoteLinkSuggestions state={suggestions} />}

      <div className={cn('grid min-h-0 flex-1', paneOpen ? 'grid-cols-2' : 'grid-cols-1')}>
        <textarea
          className="min-h-0 w-full resize-none border-0 bg-transparent px-4 py-3 font-mono text-sm leading-relaxed text-foreground outline-none"
          onChange={event => {
            setText(event.target.value)
            suggestions.update(event.target)
          }}
          onClick={event => suggestions.update(event.currentTarget)}
          onKeyDown={suggestions.onKeyDown}
          onScroll={onEditorScroll}
          readOnly={Boolean(review) || !loaded}
          ref={editorRef}
          spellCheck={false}
          value={text}
        />
        {paneOpen && (
          <div className="flex min-h-0 min-w-0 flex-col border-l border-(--ui-stroke-tertiary)">
            {review ? (
              <NoteAiPanel onAccept={accept} onReject={reject} onStop={stop} review={review} />
            ) : (
              <div
                className="relative min-h-0 flex-1 overflow-y-auto px-4 py-3"
                onScroll={onPreviewScroll}
                ref={previewRef}
              >
                <NoteBlocksPreview text={previewText} />
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
