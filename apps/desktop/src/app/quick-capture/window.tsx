import { Fragment, useEffect, useState } from 'react'

import { getRuntimeI18nLocale, I18nProvider } from '@/i18n'
import { reloadNotesDirs } from '@/store/direction-notes'
import { $activeGatewayProfile } from '@/store/profile'
import { readBootProfileKey, ThemeProvider } from '@/themes/context'

import { QuickCapture } from '.'

/** Without a gateway of its own the window takes the profile the main one was last on (for theme and language). */
const followMainWindow = () => {
  $activeGatewayProfile.set(readBootProfileKey())
  reloadNotesDirs()
}

/**
 * The capture window lives hidden between uses, so theme, language, directions and folders may have
 * changed in the main window: everything is read again each time it is shown. The text is kept (it is in the store).
 */
export function QuickCaptureWindow() {
  // Before the first render: the theme is painted from the profile.
  const [shown, setShown] = useState(() => {
    followMainWindow()

    return 0
  })

  useEffect(
    () =>
      window.hermesDesktop.quickCapture?.onShown(() => {
        followMainWindow()
        setShown(count => count + 1)
      }),
    []
  )

  return (
    <Fragment key={shown}>
      <I18nProvider initialLocale={getRuntimeI18nLocale()}>
        <ThemeProvider>
          <QuickCapture />
        </ThemeProvider>
      </I18nProvider>
    </Fragment>
  )
}
