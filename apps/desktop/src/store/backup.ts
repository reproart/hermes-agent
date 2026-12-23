import { getBackups } from '@/hermes'
import { translateNow } from '@/i18n'
import { isRemoteGateway } from '@/lib/media'

import { notify } from './notifications'

const RESTORED_KEY = 'hermes:backup:restored'

/** Replace all of Hermes' data with the backup's, then start the window anew. Throws when it did not work. */
export async function restoreEverything(archive: string) {
  const result = await window.hermesDesktop.backup.restore(archive)

  if (!result.ok) {
    throw new Error(result.error || translateNow('settings.backup.restoreFailed'))
  }

  window.sessionStorage.setItem(RESTORED_KEY, '1')
  window.location.reload()
}

/** After the reload that follows a restore: say that it worked. */
export function announceRestored() {
  if (window.sessionStorage.getItem(RESTORED_KEY)) {
    window.sessionStorage.removeItem(RESTORED_KEY)
    notify({
      durationMs: 15_000,
      kind: 'success',
      message: translateNow('settings.backup.restoredHint'),
      title: translateNow('settings.backup.restored')
    })
  }
}

let checked = false

/** Once per start: copies that have been failing for weeks are worth an interruption, one bad day is not. */
export async function warnAboutBackups(openSettings: () => void) {
  if (checked || isRemoteGateway()) {
    return
  }

  checked = true
  const overview = await getBackups().catch(() => null)

  if (overview?.overdue) {
    notify({
      action: { label: translateNow('settings.backup.open'), onClick: openSettings },
      durationMs: 0,
      kind: 'warning',
      message: translateNow('settings.backup.overdueHint'),
      title: translateNow('settings.backup.overdue')
    })
  }
}
