import { useStore } from '@nanostores/react'
import { useEffect } from 'react'

import { Codicon } from '@/components/ui/codicon'
import { Kbd, KbdCombo } from '@/components/ui/kbd'
import { useI18n } from '@/i18n'
import { $capture, beginCapture, endCapture } from '@/store/keybinds'
import {
  $captureShortcut,
  loadCaptureShortcut,
  QUICK_CAPTURE_ACTION,
  setCaptureShortcut
} from '@/store/quick-capture'

const ICON_BUTTON =
  'grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground/70 opacity-0 transition-all hover:bg-(--ui-control-active-background) hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100'

/** The one shortcut that works in any program. The main process holds it, so it can be refused. */
export function CaptureShortcutRow() {
  const k = useI18n().t.keybinds
  const shortcut = useStore($captureShortcut)
  const capturing = useStore($capture) === QUICK_CAPTURE_ACTION

  useEffect(() => void loadCaptureShortcut(), [])

  if (!shortcut) {
    return null
  }

  const { active, combo, defaultCombo, error } = shortcut
  const problem = error === 'invalid' ? k.needsModifier : error === 'taken' || (combo && !active) ? k.takenBySystem : null

  return (
    <section>
      <h3 className="px-2.5 pt-3 pb-1 text-[0.64rem] leading-none font-semibold tracking-[0.12em] text-muted-foreground/70 uppercase">
        {k.anyApp}
      </h3>
      <div className="group flex items-center gap-2.5 rounded-lg px-2.5 py-1 transition-colors hover:bg-(--chrome-action-hover)">
        <span className="min-w-0 flex-1 truncate text-[0.82rem] text-foreground/90">{k.quickCapture}</span>
        <button
          aria-label={`${k.rebind}: ${k.quickCapture}`}
          className="flex shrink-0 items-center gap-1 rounded-lg outline-none"
          onClick={() => (capturing ? endCapture() : beginCapture(QUICK_CAPTURE_ACTION))}
          title={k.rebind}
          type="button"
        >
          {capturing ? (
            <Kbd variant="capturing">{k.pressKey}</Kbd>
          ) : combo ? (
            <KbdCombo combo={combo} />
          ) : (
            <Kbd variant="ghost">{k.set}</Kbd>
          )}
        </button>
        {combo ? (
          <button
            aria-label={k.turnOff}
            className={ICON_BUTTON}
            onClick={() => void setCaptureShortcut(null)}
            title={k.turnOff}
            type="button"
          >
            <Codicon name="close" size="0.8125rem" />
          </button>
        ) : (
          <button
            aria-label={k.reset}
            className={ICON_BUTTON}
            onClick={() => void setCaptureShortcut(defaultCombo)}
            title={k.reset}
            type="button"
          >
            <Codicon name="discard" size="0.8125rem" />
          </button>
        )}
      </div>
      {problem && (
        <p className="px-2.5 pb-1 text-[0.72rem] text-amber-600 dark:text-amber-400" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
