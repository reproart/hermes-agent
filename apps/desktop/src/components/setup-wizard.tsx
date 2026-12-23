import { useStore } from '@nanostores/react'
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import { CRON_ROUTE, MESSAGING_ROUTE, NOTES_ROUTE, SETTINGS_ROUTE } from '@/app/routes'
import { RestoreDialog } from '@/app/settings/restore-dialog'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { checkModel, getBackups, getGlobalModelInfo, getToolsets, saveBackupSettings, toggleToolset } from '@/hermes'
import { LOCALE_META, useI18n } from '@/i18n'
import { CheckCircle2, Loader2 } from '@/lib/icons'
import { isRemoteGateway } from '@/lib/media'
import { $notesDirs, chooseNotesFolder, directionNotesDir } from '@/store/direction-notes'
import { notifyError } from '@/store/notifications'
import { $desktopOnboarding, startManualOnboarding } from '@/store/onboarding'
import { $semanticError, $semanticStatus, installSemantic, refreshSemanticStatus } from '@/store/semantic-search'
import { $setupStep, considerSetup, finishSetup, goToSetupStep, stepsFor } from '@/store/setup'
import type { BackupOverview, ToolsetInfo } from '@/types/hermes'

/** Off until the user turns them on, and there only on a Mac */
const AGENT_TOOLS = ['apple_calendar', 'apple_mail'] as const

type Check = { answer: string; state: 'ok' } | { error: string; state: 'failed' } | { state: 'idle' | 'running' }

/**
 * The first setup: a model, one question to see that it works, notes and their search, what the agent may use, backups.
 * After the welcome setup of Rebox: every step can be skipped, what a step does is saved at once, and at the end it says
 * what was set. The model itself is chosen on the screen that was always there (desktop-onboarding-overlay).
 */
export function SetupWizard({ enabled }: { enabled: boolean }) {
  const step = useStore($setupStep)
  const { configured, manual } = useStore($desktopOnboarding)

  useEffect(() => {
    if (enabled && configured !== null && !manual) {
      considerSetup()
    }
  }, [configured, enabled, manual])

  // While a provider is being connected, that screen is in front.
  return step && !manual ? <Wizard configured={configured === true} step={step} /> : null
}

function Wizard({ configured, step }: { configured: boolean; step: NonNullable<ReturnType<typeof $setupStep.get>> }) {
  const { locale, t } = useI18n()
  const copy = t.setup
  const navigate = useNavigate()
  const remote = isRemoteGateway()
  const dirs = useStore($notesDirs)
  const semantic = useStore($semanticStatus)
  const semanticError = useStore($semanticError)
  const [model, setModel] = useState<null | { model: string; provider: string }>(null)
  const [check, setCheck] = useState<Check>({ state: 'idle' })
  const [tools, setTools] = useState<ToolsetInfo[]>([])
  const [backup, setBackup] = useState<BackupOverview | null>(null)
  const [archive, setArchive] = useState<null | string>(null)
  const [busy, setBusy] = useState(false)
  const notesDir = dirs.default || directionNotesDir('default')

  const failed = useCallback((err: unknown) => notifyError(err, copy.failed), [copy.failed])

  useEffect(() => {
    void refreshSemanticStatus()
    getToolsets()
      .then(all => setTools(all.filter(tool => AGENT_TOOLS.some(name => name === tool.name))))
      .catch(() => undefined)

    if (!remote) {
      getBackups()
        .then(setBackup)
        .catch(() => undefined)
    }
  }, [remote])

  useEffect(() => {
    setCheck({ state: 'idle' })

    if (configured) {
      getGlobalModelInfo()
        .then(setModel)
        .catch(() => setModel(null))
    }
  }, [configured])

  const steps = stepsFor({ agent: tools.length > 0, backup: Boolean(backup), model: configured })
  const index = Math.max(0, steps.indexOf(step))
  const move = (by: number) => goToSetupStep(steps[Math.min(steps.length - 1, Math.max(0, index + by))])

  const leaveTo = (path: string) => {
    finishSetup()
    navigate(path)
  }

  const during = async (work: () => Promise<unknown>) => {
    setBusy(true)

    try {
      await work()
    } catch (err) {
      failed(err)
    } finally {
      setBusy(false)
    }
  }

  const runCheck = async () => {
    setCheck({ state: 'running' })

    try {
      setCheck({ answer: (await checkModel(LOCALE_META[locale].name)).answer, state: 'ok' })
    } catch (err) {
      setCheck({ error: err instanceof Error ? err.message : String(err), state: 'failed' })
    }
  }

  const pickArchive = async () => {
    const [path] = await window.hermesDesktop.selectPaths({
      filters: [{ extensions: ['zip'], name: 'ZIP' }],
      multiple: false,
      title: t.settings.backup.fromFile
    })

    if (path) {
      setArchive(path)
    }
  }

  const pickBackupFolder = async () => {
    const [folder] = await window.hermesDesktop.selectPaths({
      directories: true,
      multiple: false,
      title: t.settings.backup.chooseFolder
    })

    if (folder) {
      setBackup(await saveBackupSettings({ folder }))
    }
  }

  const switchTool = (name: string, enabled: boolean) =>
    during(async () => {
      await toggleToolset(name, enabled)
      setTools(all => all.map(tool => (tool.name === name ? { ...tool, enabled } : tool)))
    })

  const progress = semantic?.progress

  const percent =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null

  const set = [
    configured && model && copy.set.model(model.model),
    notesDir && copy.set.notes(notesDir),
    semantic?.installed ? copy.set.search : semantic?.installing && copy.set.searchComing,
    ...tools.filter(tool => tool.enabled).map(tool => copy.set.tool(copy.tools[tool.name as 'apple_mail'].title)),
    backup?.folder && copy.set.backup(backup.folder)
  ].filter((line): line is string => Boolean(line))

  const pages: Record<typeof step, { body: ReactNode; title: string }> = {
    welcome: {
      body: (
        <>
          <p>{copy.welcome}</p>
          <p className="text-xs text-(--ui-text-tertiary)">{copy.privacy}</p>
          <div>
            <LanguageSwitcher />
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button onClick={() => move(1)}>{copy.start}</Button>
            {!remote && (
              <Button onClick={() => void pickArchive().catch(failed)} variant="outline">
                {copy.restore}
              </Button>
            )}
          </div>
        </>
      ),
      title: copy.title
    },
    model: {
      body: (
        <>
          <p>{copy.model}</p>
          {configured && model ? (
            <Done>{copy.modelIs(model.provider, model.model)}</Done>
          ) : (
            <p className="text-xs text-(--ui-text-tertiary)">{copy.modelLater}</p>
          )}
          <div>
            <Button onClick={() => startManualOnboarding(null)} variant={configured ? 'outline' : 'default'}>
              {configured ? copy.modelChange : copy.modelConnect}
            </Button>
          </div>
        </>
      ),
      title: copy.steps.model
    },
    test: {
      body: (
        <>
          <p>{copy.test}</p>
          <div>
            <Button disabled={check.state === 'running'} onClick={() => void runCheck()} variant="outline">
              {check.state === 'running' && <Loader2 className="size-3.5 animate-spin" />}
              {copy.testRun}
            </Button>
          </div>
          {check.state === 'ok' && <Done>{check.answer || copy.testOk}</Done>}
          {check.state === 'failed' && (
            <div className="grid gap-1 text-xs text-destructive" role="alert">
              <p className="font-medium">{copy.testFailed}</p>
              <p className="wrap-anywhere">{check.error}</p>
            </div>
          )}
        </>
      ),
      title: copy.steps.test
    },
    notes: {
      body: (
        <>
          <p>{copy.notes}</p>
          {notesDir && <Done mono>{notesDir}</Done>}
          <div>
            <Button
              disabled={busy}
              onClick={() => void during(() => chooseNotesFolder('default', t.directionNotes.chooseFolder))}
              variant={notesDir ? 'outline' : 'default'}
            >
              {notesDir ? t.directionNotes.changeFolder : t.directionNotes.chooseFolder}
            </Button>
          </div>
          <p className="pt-2">{copy.search}</p>
          {semantic?.installed ? (
            <Done>{copy.searchReady}</Done>
          ) : semantic?.installing ? (
            <p className="text-xs text-(--ui-text-tertiary)" role="status">
              {t.directionNotes.semanticInstalling(percent)} {copy.background}
            </p>
          ) : (
            <div>
              <Button disabled={!semantic} onClick={() => void installSemantic()} variant="outline">
                {t.directionNotes.semanticInstall(semantic?.download_mb ?? 530)}
              </Button>
            </div>
          )}
          {semanticError && <p className="text-xs text-destructive">{semanticError}</p>}
        </>
      ),
      title: copy.steps.notes
    },
    agent: {
      body: (
        <>
          <p>{copy.agent}</p>
          {tools.map(tool => (
            <label className="flex items-start justify-between gap-4 py-1" key={tool.name}>
              <span className="grid gap-0.5">
                <span className="font-medium">{copy.tools[tool.name as 'apple_mail'].title}</span>
                <span className="text-xs text-(--ui-text-tertiary)">{copy.tools[tool.name as 'apple_mail'].hint}</span>
              </span>
              <Switch
                aria-label={copy.tools[tool.name as 'apple_mail'].title}
                checked={tool.enabled}
                disabled={busy}
                onCheckedChange={enabled => void switchTool(tool.name, enabled)}
              />
            </label>
          ))}
          <p className="text-xs text-(--ui-text-tertiary)">{copy.agentMore}</p>
        </>
      ),
      title: copy.steps.agent
    },
    backup: {
      body: (
        <>
          <p>{copy.backup}</p>
          <p className="text-xs text-(--ui-text-tertiary)">
            {backup?.folder ? t.settings.backup.folderHint : t.settings.backup.sameDisk}
          </p>
          {backup?.folder && <Done mono>{backup.folder}</Done>}
          <div>
            <Button
              disabled={busy}
              onClick={() => void during(pickBackupFolder)}
              variant={backup?.folder ? 'outline' : 'default'}
            >
              {t.settings.backup.chooseFolder}
            </Button>
          </div>
        </>
      ),
      title: copy.steps.backup
    },
    done: {
      body: (
        <>
          {set.length > 0 && (
            <div className="grid gap-1">
              <p className="font-medium">{copy.wasSet}</p>
              {set.map(line => (
                <Done key={line}>{line}</Done>
              ))}
              <p className="text-xs text-(--ui-text-tertiary)">{copy.changeable}</p>
            </div>
          )}
          <div className="grid justify-items-start gap-1.5 pt-1">
            <p className="font-medium">{copy.next}</p>
            {(
              [
                [`${SETTINGS_ROUTE}?tab=help`, copy.more.help],
                [`${SETTINGS_ROUTE}?tab=config:model`, copy.more.expert],
                [CRON_ROUTE, copy.more.automations],
                [MESSAGING_ROUTE, copy.more.messaging],
                [NOTES_ROUTE, copy.more.notes]
              ] as const
            ).map(([path, label]) => (
              <Button className="text-left" key={path} onClick={() => leaveTo(path)} size="inline" variant="text">
                {label}
              </Button>
            ))}
          </div>
          <div className="pt-2">
            <Button onClick={finishSetup}>{copy.finish}</Button>
          </div>
        </>
      ),
      title: copy.steps.done
    }
  }

  const page = pages[step]

  // Above the window with its title bar and Settings, below menus and dialogs of its own.
  return createPortal(
    <div
      aria-label={copy.title}
      className="fixed inset-0 z-[110] flex flex-col overflow-y-auto bg-(--ui-chat-surface-background) p-6"
      role="dialog"
    >
      <div className="fixed inset-x-0 top-0 h-(--titlebar-height) [-webkit-app-region:drag]" />
      <div className="m-auto grid w-full max-w-xl gap-4 rounded-xl border border-(--stroke-nous) bg-(--ui-chat-bubble-background) p-6 text-sm shadow-nous">
        <div className="flex items-center justify-between gap-3 text-xs text-(--ui-text-tertiary)">
          <span>{copy.progress(index + 1, steps.length)}</span>
          {step !== 'done' && (
            <Button onClick={finishSetup} size="inline" variant="text">
              {copy.skipAll}
            </Button>
          )}
        </div>
        <h2 className="text-lg font-semibold tracking-tight">{page.title}</h2>
        <div className="grid gap-3 leading-6">{page.body}</div>
        {step !== 'welcome' && (
          <div className="flex justify-between gap-2 border-t border-(--ui-stroke-tertiary) pt-4">
            <Button onClick={() => move(-1)} variant="ghost">
              {t.common.back}
            </Button>
            {step !== 'done' && (
              <Button onClick={() => move(1)} variant={step === 'model' && !configured ? 'outline' : 'default'}>
                {copy.nextStep}
              </Button>
            )}
          </div>
        )}
      </div>
      <RestoreDialog copy={archive ? { notes: null, path: archive } : null} onClose={() => setArchive(null)} />
    </div>,
    document.body
  )
}

function Done({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return (
    <p className="flex items-start gap-1.5" role="status">
      <CheckCircle2 className="mt-1 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      <span className={mono ? 'font-mono text-xs leading-6 wrap-anywhere' : 'wrap-anywhere'}>{children}</span>
    </p>
  )
}
