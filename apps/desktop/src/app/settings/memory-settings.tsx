import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { changeMemoryEntry, getMemoryEntries, resolveMemoryPending } from '@/hermes'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { notifyError } from '@/store/notifications'
import type { MemoryPendingWrite, MemoryState, MemoryTarget } from '@/types/hermes'

import { DiarySection } from './diary-section'
import { SettingsContent } from './primitives'

type Target = 'memory' | 'user'

function UsageBar({ percent }: { percent: number }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-(--ui-bg-quaternary)">
      <div
        className={cn('h-full transition-[width]', percent >= 90 ? 'bg-amber-500' : 'bg-primary')}
        style={{ width: `${Math.max(percent, 2)}%` }}
      />
    </div>
  )
}

/**
 * The agent's built-in memory, entry by entry: see it, edit it, delete it, add to it. Writes go
 * through the same store the agent's `memory` tool uses (limits, injection scan, locking). The
 * agent reads memory when a session starts, so a change applies to new sessions.
 */
export function MemorySettings() {
  const copy = useI18n().t.settings.memoryEditor
  const [state, setState] = useState<MemoryState | null>(null)
  const [editing, setEditing] = useState<null | { target: Target; text: string; original: string }>(null)
  const [adding, setAdding] = useState<null | { target: Target; text: string }>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setState(await getMemoryEntries())
    } catch (err) {
      notifyError(err, copy.failed)
    }
  }, [copy.failed])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (change: () => Promise<MemoryState>): Promise<boolean> => {
    setBusy(true)

    try {
      setState(await change())

      return true
    } catch (err) {
      notifyError(err, copy.failed)

      return false
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async () => {
    if (!editing || !editing.text.trim()) {
      return
    }

    if (editing.text.trim() === editing.original) {
      setEditing(null)

      return
    }

    if (
      await run(() =>
        changeMemoryEntry({
          action: 'replace',
          content: editing.text.trim(),
          old_text: editing.original,
          target: editing.target
        })
      )
    ) {
      setEditing(null)
    }
  }

  const saveAdd = async () => {
    if (!adding || !adding.text.trim()) {
      return
    }

    if (await run(() => changeMemoryEntry({ action: 'add', content: adding.text.trim(), target: adding.target }))) {
      setAdding(null)
    }
  }

  const remove = (target: Target, text: string) => {
    if (window.confirm(copy.deleteConfirm)) {
      void run(() => changeMemoryEntry({ action: 'remove', old_text: text, target }))
    }
  }

  if (!state) {
    return <SettingsContent>{null}</SettingsContent>
  }

  const section = (target: Target, title: string, hint: string, data: MemoryTarget, enabled: boolean) => (
    <section className="grid gap-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-xs text-(--ui-text-tertiary)">{hint}</p>
      </div>

      {!enabled && <p className="text-xs text-amber-600 dark:text-amber-400">{copy.disabled}</p>}

      <div className="grid gap-1">
        <UsageBar percent={data.percent} />
        <p className="text-xs text-(--ui-text-tertiary)">{copy.chars(data.chars, data.limit)}</p>
      </div>

      {data.entries.length === 0 && !adding?.target && (
        <p className="py-1 text-xs text-muted-foreground">{copy.empty}</p>
      )}

      {data.entries.map(entry =>
        editing && editing.target === target && editing.original === entry.text ? (
          <div className="grid gap-2 rounded-md border border-(--ui-stroke-secondary) p-2" key={entry.text}>
            <textarea
              autoFocus
              className="min-h-20 rounded-md border border-(--ui-stroke-secondary) bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:border-ring"
              onChange={event => setEditing({ ...editing, text: event.target.value })}
              value={editing.text}
            />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setEditing(null)} size="xs" variant="ghost">
                {copy.cancel}
              </Button>
              <Button disabled={busy || !editing.text.trim()} onClick={() => void saveEdit()} size="xs">
                {copy.save}
              </Button>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              'group flex items-start gap-2 rounded-md border px-3 py-2',
              entry.blocked ? 'border-destructive/50 bg-destructive/5' : 'border-(--ui-stroke-tertiary)'
            )}
            key={entry.text}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm whitespace-pre-wrap wrap-anywhere">{entry.text}</p>
              {entry.blocked && <p className="mt-1 text-xs text-destructive">{copy.blocked}</p>}
            </div>
            <div className="flex shrink-0 gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              {!entry.blocked && (
                <Button
                  onClick={() => setEditing({ original: entry.text, target, text: entry.text })}
                  size="xs"
                  variant="ghost"
                >
                  {copy.edit}
                </Button>
              )}
              <Button onClick={() => remove(target, entry.text)} size="xs" variant="ghost">
                {copy.delete}
              </Button>
            </div>
          </div>
        )
      )}

      {adding?.target === target ? (
        <div className="grid gap-2 rounded-md border border-(--ui-stroke-secondary) p-2">
          <textarea
            autoFocus
            className="min-h-20 rounded-md border border-(--ui-stroke-secondary) bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:border-ring"
            onChange={event => setAdding({ ...adding, text: event.target.value })}
            placeholder={copy.addPlaceholder}
            value={adding.text}
          />
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAdding(null)} size="xs" variant="ghost">
              {copy.cancel}
            </Button>
            <Button disabled={busy || !adding.text.trim()} onClick={() => void saveAdd()} size="xs">
              {copy.add}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button onClick={() => setAdding({ target, text: '' })} size="xs" variant="secondary">
            + {copy.add}
          </Button>
        </div>
      )}
    </section>
  )

  const pending = (item: MemoryPendingWrite) => (
    <div
      className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2"
      key={item.id}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm whitespace-pre-wrap wrap-anywhere">{item.summary || item.content}</p>
        <p className="mt-0.5 text-[0.6875rem] text-(--ui-text-tertiary)">
          {item.action} · {item.target} · {copy.origin(item.origin)}
        </p>
      </div>
      <Button
        disabled={busy}
        onClick={() => void run(() => resolveMemoryPending(item.id, 'reject'))}
        size="xs"
        variant="ghost"
      >
        {copy.reject}
      </Button>
      <Button disabled={busy} onClick={() => void run(() => resolveMemoryPending(item.id, 'approve'))} size="xs">
        {copy.approve}
      </Button>
    </div>
  )

  return (
    <SettingsContent>
      <div className="grid gap-6 py-2">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold">{copy.title}</h2>
          <p className="text-sm text-(--ui-text-tertiary)">{copy.intro}</p>
          <p className="text-xs text-(--ui-text-tertiary)">{copy.nudge(state.nudge_interval)}</p>
          {state.write_approval && <p className="text-xs text-(--ui-text-tertiary)">{copy.approvalOn}</p>}
        </div>

        {state.pending.length > 0 && (
          <section className="grid gap-2">
            <div>
              <h3 className="text-sm font-semibold">{copy.pendingTitle}</h3>
              <p className="text-xs text-(--ui-text-tertiary)">{copy.pendingHint}</p>
            </div>
            {state.pending.map(pending)}
          </section>
        )}

        {section('user', copy.userTitle, copy.userHint, state.user, state.user_profile_enabled)}
        {section('memory', copy.memoryTitle, copy.memoryHint, state.memory, state.memory_enabled)}
        <DiarySection />
      </div>
    </SettingsContent>
  )
}
