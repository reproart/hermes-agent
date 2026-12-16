import { useCallback, useEffect, useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { deleteCustomProvider, listCustomProviders, saveCustomProvider, validateProviderCredential } from '@/hermes'
import { useI18n } from '@/i18n'
import { Plus } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { notify, notifyError } from '@/store/notifications'
import type { CustomProvider } from '@/types/hermes'

interface Draft {
  apiKey: string
  baseUrl: string
  /** Set when editing an existing provider: its name is its identity and cannot change. */
  editing: boolean
  models: string
  name: string
}

const emptyDraft: Draft = { apiKey: '', baseUrl: '', editing: false, models: '', name: '' }

const splitModels = (text: string) => [
  ...new Set(
    text
      .split(/[\n,]/)
      .map(item => item.trim())
      .filter(Boolean)
  )
]

/**
 * Named OpenAI-compatible endpoints. The backend already supports any number of them
 * (`custom_providers`); this is the list + add/edit/delete form. Keys are written to `.env`
 * by the backend and never come back to the UI, so editing shows "key saved" and only a typed
 * key replaces it.
 */
export function CustomProvidersSection() {
  const copy = useI18n().t.settings.providers.custom
  const modelsId = useId()
  const [providers, setProviders] = useState<CustomProvider[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [detecting, setDetecting] = useState(false)

  const load = useCallback(async () => {
    try {
      setProviders((await listCustomProviders()).providers)
    } catch (err) {
      setProviders([])
      notifyError(err, copy.addFailed)
    }
  }, [copy.addFailed])

  useEffect(() => {
    void load()
  }, [load])

  const patch = (next: Partial<Draft>) => setDraft(current => (current ? { ...current, ...next } : current))

  const save = async () => {
    if (!draft) {
      return
    }

    setBusy(true)

    try {
      const result = await saveCustomProvider({
        apiKey: draft.apiKey.trim() || undefined,
        baseUrl: draft.baseUrl.trim(),
        create: !draft.editing,
        // Untouched models on an edit are left as they are (undefined = keep).
        models: draft.models.trim() || draft.editing ? splitModels(draft.models) : undefined,
        name: draft.name.trim()
      })

      setProviders(result.providers)
      setDraft(null)
      notify({ durationMs: 2_500, kind: 'success', message: draft.name.trim(), title: copy.saved })
    } catch (err) {
      notifyError(err, copy.saveFailed)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (provider: CustomProvider) => {
    if (!window.confirm(copy.deleteConfirm(provider.name))) {
      return
    }

    try {
      setProviders((await deleteCustomProvider(provider.name)).providers)
    } catch (err) {
      notifyError(err, copy.deleteFailed)
    }
  }

  const detect = async () => {
    if (!draft?.baseUrl.trim()) {
      return
    }

    setDetecting(true)

    try {
      const result = await validateProviderCredential('OPENAI_BASE_URL', draft.baseUrl.trim(), draft.apiKey.trim())

      if (!result.reachable) {
        notify({ kind: 'warning', message: draft.baseUrl.trim(), title: copy.detectFailed })
      } else if (result.models?.length) {
        patch({ models: result.models.join('\n') })
      } else {
        notify({ kind: 'info', message: draft.baseUrl.trim(), title: copy.detectNone })
      }
    } catch (err) {
      notifyError(err, copy.detectFailed)
    } finally {
      setDetecting(false)
    }
  }

  const canSave = Boolean(draft?.name.trim() && draft.baseUrl.trim()) && !busy

  return (
    <section className="grid gap-2">
      <div className="flex items-center gap-2">
        <h3 className="text-[length:var(--conversation-text-font-size)] font-medium">{copy.title}</h3>
        {!draft && (
          <Button className="ml-auto" onClick={() => setDraft({ ...emptyDraft })} size="xs" variant="secondary">
            <Plus />
            {copy.add}
          </Button>
        )}
      </div>
      <p className="text-[length:var(--conversation-caption-font-size)] text-(--ui-text-tertiary)">{copy.hint}</p>

      {providers?.length === 0 && !draft && (
        <p className="py-2 text-[length:var(--conversation-caption-font-size)] text-muted-foreground">{copy.empty}</p>
      )}

      {providers?.map(provider => (
        <div
          className="flex items-center gap-3 rounded-md border border-(--ui-stroke-tertiary) px-3 py-2"
          key={provider.name}
        >
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{provider.name}</div>
            <div className="truncate font-mono text-[0.68rem] text-muted-foreground/70" title={provider.base_url}>
              {provider.base_url}
            </div>
          </div>
          {provider.models.length > 0 && (
            <span className="shrink-0 text-xs text-(--ui-text-tertiary)">
              {copy.modelsCount(provider.models.length)}
            </span>
          )}
          <span
            className={cn(
              'shrink-0 text-xs',
              provider.has_key ? 'text-(--ui-text-tertiary)' : 'text-muted-foreground/60'
            )}
          >
            {provider.has_key ? copy.keySaved : copy.keyMissing}
          </span>
          <Button
            onClick={() =>
              setDraft({
                apiKey: '',
                baseUrl: provider.base_url,
                editing: true,
                models: provider.models.join('\n'),
                name: provider.name
              })
            }
            size="xs"
            variant="ghost"
          >
            {copy.edit}
          </Button>
          <Button onClick={() => void remove(provider)} size="xs" variant="ghost">
            {copy.delete}
          </Button>
        </div>
      ))}

      {draft && (
        <div className="grid gap-2 rounded-md border border-(--ui-stroke-secondary) p-3">
          <label className="grid gap-1 text-xs text-(--ui-text-secondary)">
            {copy.name}
            <Input
              autoFocus={!draft.editing}
              disabled={draft.editing}
              onChange={event => patch({ name: event.target.value })}
              placeholder={copy.namePlaceholder}
              value={draft.name}
            />
          </label>
          <label className="grid gap-1 text-xs text-(--ui-text-secondary)">
            {copy.baseUrl}
            <Input
              onChange={event => patch({ baseUrl: event.target.value })}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
              value={draft.baseUrl}
            />
          </label>
          <label className="grid gap-1 text-xs text-(--ui-text-secondary)">
            {copy.apiKey}
            <Input
              autoComplete="off"
              onChange={event => patch({ apiKey: event.target.value })}
              placeholder={draft.editing ? copy.apiKeyKeep : copy.apiKeyPlaceholder}
              spellCheck={false}
              type="password"
              value={draft.apiKey}
            />
          </label>
          <div className="grid gap-1 text-xs text-(--ui-text-secondary)">
            <div className="flex items-center gap-2">
              <label htmlFor={modelsId}>{copy.models}</label>
              <Button
                disabled={!draft.baseUrl.trim() || detecting}
                onClick={() => void detect()}
                size="xs"
                type="button"
                variant="text"
              >
                {copy.detect}
              </Button>
            </div>
            <textarea
              className="min-h-16 rounded-md border border-(--ui-stroke-secondary) bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:border-ring"
              id={modelsId}
              onChange={event => patch({ models: event.target.value })}
              placeholder={copy.modelsPlaceholder}
              spellCheck={false}
              value={draft.models}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setDraft(null)} size="xs" variant="ghost">
              {copy.cancel}
            </Button>
            <Button disabled={!canSave} onClick={() => void save()} size="xs">
              {copy.save}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
