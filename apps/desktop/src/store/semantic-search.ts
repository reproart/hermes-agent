import { atom } from 'nanostores'

import { getSemanticStatus, installSemanticModel } from '@/hermes'
import type { SemanticStatus } from '@/types/hermes'

/**
 * The state of the local embedding model behind "search notes by meaning". The model is a
 * ~530 MB one-time download done by the backend; while it runs we poll its status.
 */

export const $semanticStatus = atom<null | SemanticStatus>(null)
export const $semanticError = atom<null | string>(null)

const POLL_MS = 1_000
let pollTimer: null | ReturnType<typeof setTimeout> = null

function stopPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function track(status: SemanticStatus) {
  $semanticStatus.set(status)
  $semanticError.set(status.error)
  stopPolling()

  if (status.installing) {
    pollTimer = setTimeout(() => void refreshSemanticStatus(), POLL_MS)
  }
}

export async function refreshSemanticStatus(): Promise<void> {
  try {
    track(await getSemanticStatus())
  } catch (err) {
    stopPolling()
    $semanticError.set(err instanceof Error ? err.message : String(err))
  }
}

export async function installSemantic(): Promise<void> {
  $semanticError.set(null)

  try {
    track(await installSemanticModel())
  } catch (err) {
    $semanticError.set(err instanceof Error ? err.message : String(err))
  }
}
