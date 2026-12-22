import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { applyLocalApi, getLocalApi, setLocalApi } from '@/hermes'
import { translateNow, useI18n } from '@/i18n'
import { Eye, EyeOff } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { notifyError } from '@/store/notifications'
import type { LocalApiState } from '@/types/hermes'

import { CONTROL_TEXT } from './constants'
import { SettingsContent } from './primitives'

const POLL_MS = 1_500
const STARTUP_BUDGET_MS = 30_000

type Tone = 'off' | 'ok' | 'warn'

/**
 * The gateway's API server as a settings card: on/off, port, token (copy, rotate), live status,
 * and a ready-to-paste example. Settings go to the profile's `.env`; the gateway reads them when it
 * starts, so turning the API on also starts (or restarts) the gateway and waits for it to answer.
 */
export function LocalApiSettings() {
  const copy = useI18n().t.settings.localApi
  const [state, setState] = useState<LocalApiState | null>(null)
  const [port, setPort] = useState('')
  const [reveal, setReveal] = useState(false)
  const [starting, setStarting] = useState(false)
  const [pending, setPending] = useState(false)
  const deadline = useRef(0)

  const refresh = useCallback(async () => {
    try {
      const next = await getLocalApi()

      setState(next)
      setPort(current => current || String(next.port))

      if (next.listening) {
        setStarting(false)
      }
    } catch (err) {
      notifyError(err, copy.saveFailed)
    }
  }, [copy.saveFailed])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Poll while the gateway is coming up (or a restart is pending), and slowly otherwise.
  useEffect(() => {
    const timer = setInterval(
      () => {
        if (starting && Date.now() > deadline.current) {
          setStarting(false)
        }

        void refresh()
      },
      starting ? POLL_MS : 5_000
    )

    return () => clearInterval(timer)
  }, [refresh, starting])

  const run = async (change: () => Promise<LocalApiState>, applyNow: boolean) => {
    try {
      const next = await change()

      setState(next)
      setPort(String(next.port))

      if (applyNow) {
        await applyLocalApi()
        deadline.current = Date.now() + STARTUP_BUDGET_MS
        setStarting(true)
        setPending(false)
      } else {
        setPending(true)
      }
    } catch (err) {
      notifyError(err, copy.saveFailed)
    }
  }

  const restart = async () => {
    try {
      await applyLocalApi()
      deadline.current = Date.now() + STARTUP_BUDGET_MS
      setStarting(true)
      setPending(false)
    } catch (err) {
      notifyError(err, copy.saveFailed)
    }
  }

  if (!state) {
    return <SettingsContent>{null}</SettingsContent>
  }

  let tone: Tone = 'off'
  let label = copy.statusOff

  if (state.enabled && state.listening) {
    tone = 'ok'
    label = copy.statusOn(state.url)
  } else if (state.enabled && starting) {
    tone = 'warn'
    label = copy.statusStarting
  } else if (state.enabled) {
    tone = 'warn'
    label = copy.statusNoGateway
  }

  const portNumber = Number(port)

  const portChanged =
    Number.isInteger(portNumber) && portNumber !== state.port && portNumber >= 1024 && portNumber <= 65535

  const token = state.token || '<token>'

  const example = `curl -s ${state.url}/v1/tasks \\\n  -H "Authorization: Bearer ${token}"`

  const debugExample = `curl -s "${state.url}/v1/debug/last-request?view=summary" \\\n  -H "Authorization: Bearer ${token}"`

  return (
    <SettingsContent>
      <div className="grid gap-4 py-2">
        <h2 className="text-lg font-semibold">{copy.title}</h2>
        <p className="text-sm text-(--ui-text-tertiary)">{copy.intro}</p>

        <label className="flex items-center gap-3 text-sm">
          <Switch checked={state.enabled} onCheckedChange={on => void run(() => setLocalApi({ enabled: on }), on)} />
          {copy.toggle}
        </label>

        <div>
          <span
            className={cn(
              'inline-block rounded-full px-3 py-1 text-xs font-semibold tracking-wide',
              tone === 'ok' && 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
              tone === 'warn' && 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
              tone === 'off' && 'bg-(--ui-bg-quaternary) text-(--ui-text-tertiary)'
            )}
          >
            {label}
          </span>
        </div>

        {!state.loopback_only && <p className="text-xs text-destructive">{copy.networkWarning}</p>}

        {state.enabled && (
          <>
            <div className="grid gap-1">
              <label className="text-sm font-medium" htmlFor="local-api-port">
                {copy.port}
              </label>
              <div className="flex items-center gap-2">
                <Input
                  className={cn('w-32', CONTROL_TEXT)}
                  id="local-api-port"
                  inputMode="numeric"
                  onChange={event => setPort(event.target.value.replace(/\D/g, ''))}
                  value={port}
                />
                <Button
                  disabled={!portChanged}
                  onClick={() => void run(() => setLocalApi({ port: portNumber }), true)}
                  size="xs"
                  variant="secondary"
                >
                  {copy.portApply}
                </Button>
              </div>
            </div>

            <div className="grid gap-1">
              <span className="text-sm font-medium">{copy.token}</span>
              <div className="relative">
                <Input
                  className={cn('pr-9 font-mono', CONTROL_TEXT)}
                  readOnly
                  type={reveal ? 'text' : 'password'}
                  value={state.token}
                />
                <button
                  aria-label={translateNow(reveal ? 'notifications.hide' : 'notifications.show')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-(--ui-text-tertiary) hover:text-foreground"
                  onClick={() => setReveal(on => !on)}
                  type="button"
                >
                  {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <CopyButton buttonSize="xs" label={copy.copy} text={state.token} />
                <Button
                  className="text-destructive"
                  onClick={() => {
                    if (window.confirm(copy.newTokenConfirm)) {
                      void run(() => setLocalApi({ rotate_token: true }), false)
                    }
                  }}
                  size="xs"
                  variant="ghost"
                >
                  {copy.newToken}
                </Button>
              </div>
              <p className="text-xs text-(--ui-text-tertiary)">{copy.fileHint}</p>
              <code className="rounded-md bg-(--ui-bg-quaternary) px-2 py-1 font-mono text-xs break-all">
                {state.discovery_file}
              </code>
            </div>

            <div className="grid gap-1">
              <label className="flex items-center gap-3 text-sm">
                <Switch
                  checked={state.debug_endpoint}
                  onCheckedChange={on => void run(() => setLocalApi({ debug_endpoint: on }), false)}
                />
                {copy.debugEndpoint}
              </label>
              <p className="text-xs text-(--ui-text-tertiary)">{copy.debugEndpointHint}</p>
            </div>

            {pending && (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-(--ui-text-secondary)">{copy.restartNeeded}</span>
                <Button onClick={() => void restart()} size="xs" variant="secondary">
                  {copy.restartButton}
                </Button>
              </div>
            )}

            <div className="grid gap-1">
              <span className="text-sm font-medium">{copy.example}</span>
              <pre className="overflow-x-auto rounded-md bg-(--ui-bg-quaternary) px-3 py-2 font-mono text-xs">
                {example}
              </pre>
              {state.debug_endpoint && (
                <>
                  <span className="mt-2 text-sm font-medium">{copy.debugExample}</span>
                  <pre className="overflow-x-auto rounded-md bg-(--ui-bg-quaternary) px-3 py-2 font-mono text-xs">
                    {debugExample}
                  </pre>
                </>
              )}
              <p className="text-xs text-(--ui-text-tertiary)">
                {copy.exampleTail}{' '}
                <a
                  className="underline"
                  href={state.docs}
                  onClick={event => {
                    event.preventDefault()
                    void window.hermesDesktop.openExternal(state.docs)
                  }}
                  rel="noreferrer"
                  target="_blank"
                >
                  {copy.docs}
                </a>
              </p>
            </div>
          </>
        )}
      </div>
    </SettingsContent>
  )
}
