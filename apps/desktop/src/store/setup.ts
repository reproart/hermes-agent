import { atom } from 'nanostores'

import { translateNow } from '@/i18n'
import { notify } from '@/store/notifications'
import { $desktopOnboarding, dismissFirstRunOnboarding, wasSetUpBefore } from '@/store/onboarding'

/** The steps of the first setup, in their order; some are left out where they make no sense (see stepsFor). */
export const SETUP_STEPS = ['welcome', 'model', 'test', 'notes', 'agent', 'backup', 'done'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

interface SetupMemory {
  /** Went to the end, or was skipped */
  completed: boolean
  /** The offer to go on with a setup that was closed half way was made once */
  offered: boolean
  step: null | SetupStep
}

const KEY = 'hermes.desktop.setup.v1'

function read(): SetupMemory {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<SetupMemory>

    return {
      completed: saved.completed === true,
      offered: saved.offered === true,
      step: SETUP_STEPS.includes(saved.step as SetupStep) ? (saved.step as SetupStep) : null
    }
  } catch {
    return { completed: false, offered: false, step: null }
  }
}

function remember(change: Partial<SetupMemory>) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...read(), ...change }))
  } catch {
    // Without storage the setup is simply offered again.
  }
}

/** The step that is open, or null */
export const $setupStep = atom<null | SetupStep>(null)

export function goToSetupStep(step: SetupStep) {
  remember({ step })
  $setupStep.set(step)
}

/** From Help or ⌘K: from the beginning, also when it was done before. */
export const startSetup = () => goToSetupStep('welcome')

export function finishSetup() {
  remember({ completed: true })
  $setupStep.set(null)

  // Without this the question about a provider, which waits behind the setup, would come right after "Skip".
  if ($desktopOnboarding.get().configured !== true) {
    dismissFirstRunOnboarding()
  }
}

/** As it was when the window opened: the first check of the model writes it down too. */
const RETURNING = wasSetUpBefore()

/**
 * Once the app has started. The setup opens by itself on the first start on this computer, also when a model is found (a
 * key in the environment, a Hermes used in the terminal): there is more to set up than that. Who closed it half way is
 * asked once whether to go on.
 */
export function considerSetup(returning = RETURNING) {
  const memory = read()

  if (memory.completed || $setupStep.get()) {
    return
  }

  if (!returning) {
    goToSetupStep(memory.step ?? 'welcome')
  } else if (memory.step && memory.step !== 'welcome' && !memory.offered) {
    const step = memory.step
    remember({ offered: true })
    notify({
      action: { label: translateNow('setup.resume'), onClick: () => goToSetupStep(step) },
      durationMs: 0,
      kind: 'info',
      message: translateNow('setup.resumeHint'),
      title: translateNow('setup.title')
    })
  }
}

export function stepsFor(has: { agent: boolean; backup: boolean; model: boolean }): SetupStep[] {
  return SETUP_STEPS.filter(
    step => (step !== 'test' || has.model) && (step !== 'agent' || has.agent) && (step !== 'backup' || has.backup)
  )
}
