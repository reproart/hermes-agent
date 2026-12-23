import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

import { useI18n } from '@/i18n'
import { announceRestored, warnAboutBackups } from '@/store/backup'

import { SETTINGS_ROUTE } from '../routes'

/** What to tell at the start of the app, once the interface language is known (it comes with the settings). */
export function useStartupNotices() {
  const { isLoadingConfig } = useI18n()
  const navigate = useNavigate()
  const loading = useRef(false)

  useEffect(() => {
    if (isLoadingConfig) {
      loading.current = true
    } else if (loading.current) {
      loading.current = false
      announceRestored()
      void warnAboutBackups(() => navigate(`${SETTINGS_ROUTE}?tab=backup`))
    }
  }, [isLoadingConfig, navigate])
}
