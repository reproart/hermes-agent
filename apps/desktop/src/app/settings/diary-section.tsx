import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { getDiary, setDiary } from '@/hermes'
import { useI18n } from '@/i18n'
import { notifyError } from '@/store/notifications'
import type { DiaryState } from '@/types/hermes'

/**
 * The model's own diary: on or off, where it lies, how much there is. Its text is deliberately not shown here; the
 * files are there for whoever wants to open them.
 */
export function DiarySection() {
  const copy = useI18n().t.settings.diary
  const [state, setState] = useState<DiaryState | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getDiary()
      .then(setState)
      .catch(err => notifyError(err, copy.failed))
  }, [copy.failed])

  if (!state) {
    return null
  }

  const change = async (body: { enabled: boolean; folder?: string }) => {
    setBusy(true)

    try {
      setState(await setDiary({ ...body, name: copy.name }))
    } catch (err) {
      notifyError(err, copy.failed)
    } finally {
      setBusy(false)
    }
  }

  const chooseFolder = async () => {
    const [folder] = await window.hermesDesktop.selectPaths({ directories: true, multiple: false, title: copy.move })

    if (folder) {
      await change({ enabled: true, folder })
    }
  }

  return (
    <section className="grid gap-2">
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">{copy.title}</span>
        <Switch checked={state.enabled} disabled={busy} onCheckedChange={enabled => void change({ enabled })} />
      </label>
      <p className="text-xs text-(--ui-text-tertiary)">{copy.intro}</p>
      {state.enabled && (
        <>
          <p className="text-xs text-(--ui-text-secondary)">
            {copy.count(state.entries)} {copy.consulted(state.consulted)}
          </p>
          {Object.values(state.states).some(Boolean) && (
            <p className="text-xs text-(--ui-text-secondary)">
              {copy.expectations(state.states.expected, state.states['came-true'], state.states.refuted)}{' '}
              {copy.open(state.states.open)}
            </p>
          )}
          <p className="flex flex-wrap items-center gap-2 text-xs text-(--ui-text-tertiary)">
            <span className="font-mono wrap-anywhere">{state.folder}</span>
            <Button disabled={busy} onClick={() => void chooseFolder()} size="xs" variant="ghost">
              {copy.move}
            </Button>
          </p>
          {state.missing && <p className="text-xs text-destructive">{copy.missing}</p>}
        </>
      )}
    </section>
  )
}
