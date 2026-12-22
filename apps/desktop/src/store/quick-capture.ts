import { atom } from 'nanostores'

import type { QuickCaptureShortcut } from '@/global'
import { captureCardDraft } from '@/lib/card-drafts'
import { type CardOwner, directionBoardSlug } from '@/lib/direction-cards'
import { persistString, storedString } from '@/lib/storage'
import { addCard } from '@/store/direction'
import { directionNotesDir, saveAnswerToNotes } from '@/store/direction-notes'

/** The capture form: a small window over any program (electron/quick-capture.cjs) that saves one thought. */

export const CAPTURE_MODES = ['card', 'note', 'ask'] as const

export type CaptureMode = (typeof CAPTURE_MODES)[number]

const MODE_KEY = 'hermes:quick-capture:mode'
const DIRECTION_KEY = 'hermes:quick-capture:direction'
const QUICK_CAPTURE_FLAG = 'capture'

export const isQuickCaptureWindow = () => new URLSearchParams(window.location.search).get('win') === QUICK_CAPTURE_FLAG

const storedMode = (): CaptureMode => CAPTURE_MODES.find(mode => mode === storedString(MODE_KEY)) ?? 'card'

export const $captureText = atom('')
export const $captureMode = atom<CaptureMode>(storedMode())
/** The direction last captured into; '' until one is chosen. */
export const $captureDirection = atom(storedString(DIRECTION_KEY) ?? '')

export function setCaptureMode(mode: CaptureMode) {
  $captureMode.set(mode)
  persistString(MODE_KEY, mode)
}

export function setCaptureDirection(direction: string) {
  $captureDirection.set(direction)
  persistString(DIRECTION_KEY, direction)
}

export interface CaptureRequest {
  direction: string
  due: null | string
  mode: CaptureMode
  owner: CardOwner
  text: string
}

/** What was saved by the capture window, so the main one can show it. */
export interface Captured {
  direction: string
  kind: 'card' | 'note'
}

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('hermes:quick-capture')

export function onCaptured(handler: (captured: Captured) => void): () => void {
  const listener = (event: MessageEvent<Captured>) => handler(event.data)

  channel?.addEventListener('message', listener)

  return () => channel?.removeEventListener('message', listener)
}

/** Save the thought. Rejects when it was not saved, so the form keeps the text. */
export async function capture({ direction, due, mode, owner, text }: CaptureRequest) {
  if (mode === 'ask') {
    await window.hermesDesktop.quickCapture?.ask({ profile: direction, text })

    return
  }

  if (mode === 'card') {
    await addCard(direction, { ...captureCardDraft(text), due, owner })
  } else {
    if (!directionNotesDir(direction)) {
      throw new Error('no notes folder')
    }

    await saveAnswerToNotes(direction, text, '')
  }

  channel?.postMessage({ direction: directionBoardSlug(direction), kind: mode } satisfies Captured)
}

// ── The system-wide shortcut (owned by the main process) ────────────────────

export const QUICK_CAPTURE_ACTION = 'global.quickCapture'

export const $captureShortcut = atom<null | QuickCaptureShortcut>(null)

export async function loadCaptureShortcut() {
  $captureShortcut.set((await window.hermesDesktop?.quickCapture?.getShortcut()) ?? null)
}

/** `null` turns it off. A refused shortcut leaves the current one; the reason stays in the state. */
export async function setCaptureShortcut(combo: null | string) {
  $captureShortcut.set((await window.hermesDesktop.quickCapture?.setShortcut(combo)) ?? null)
}

export async function resetCaptureShortcut() {
  const current = $captureShortcut.get()

  if (current && current.combo !== current.defaultCombo) {
    await setCaptureShortcut(current.defaultCombo)
  }
}
