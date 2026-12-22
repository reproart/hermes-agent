// Quick capture — a small window over any program, opened by a system-wide
// shortcut. The Electron-free parts (shortcut translation, its saved value,
// window position, URL) live here so they can be tested with node --test.

const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const CAPTURE_WIDTH = 600
const CAPTURE_HEIGHT = 300

// Not Cmd+Space / Ctrl+Space / Ctrl+Option+Space: macOS uses those for Spotlight
// and for switching the keyboard layout.
const DEFAULT_COMBO = 'alt+shift+space'

const MODIFIERS = { alt: 'Alt', ctrl: 'Control', mod: 'CommandOrControl', shift: 'Shift' }

const NAMED_KEYS = {
  backspace: 'Backspace',
  down: 'Down',
  enter: 'Return',
  left: 'Left',
  right: 'Right',
  space: 'Space',
  tab: 'Tab',
  up: 'Up'
}

// The renderer's combo ("alt+shift+space", see src/lib/keybinds/combo.ts) as an
// Electron accelerator. null when it must not be taken system-wide: a plain key
// or Shift+key would stop working in every other program.
function comboToAccelerator(combo) {
  if (typeof combo !== 'string') return null

  const parts = combo.split('+')
  const key = parts.pop()
  const modifiers = parts.map(part => MODIFIERS[part])

  if (!key || modifiers.includes(undefined)) return null

  const functionKey = /^f([1-9]|1\d|2[0-4])$/.test(key)

  if (!functionKey && !parts.some(part => part !== 'shift')) return null

  const name = NAMED_KEYS[key] || (functionKey || /^[a-z0-9]$/.test(key) ? key.toUpperCase() : null)
  const base = name || (/^[`\\[\],=\-.';/]$/.test(key) ? key : null)

  return base ? [...modifiers, base].join('+') : null
}

// Holds the one shortcut: registered with the system, saved between runs.
// `combo: null` means the user turned it off; `active: false` with a combo means
// another program already owns it.
function createCaptureShortcut({ filePath, globalShortcut, log = () => {}, onPress }) {
  let combo = DEFAULT_COMBO
  let registered = null

  const register = accelerator => {
    try {
      return globalShortcut.register(accelerator, onPress)
    } catch (error) {
      log(`[quick-capture] ${accelerator}: ${error.message}`)

      return false
    }
  }

  const state = () => ({ active: registered !== null, combo, defaultCombo: DEFAULT_COMBO })

  function start() {
    try {
      const saved = JSON.parse(fs.readFileSync(filePath, 'utf8')).combo

      if (saved === null || comboToAccelerator(saved)) combo = saved
    } catch {
      // Not saved yet, or unreadable: the default applies.
    }

    const accelerator = combo && comboToAccelerator(combo)

    if (accelerator && register(accelerator)) registered = accelerator

    return state()
  }

  // The old shortcut keeps working unless the new one could be taken.
  function set(next) {
    const accelerator = next === null ? null : comboToAccelerator(next)

    if (next !== null && !accelerator) return { ...state(), error: 'invalid' }

    if (accelerator !== registered) {
      if (accelerator && !register(accelerator)) return { ...state(), error: 'taken' }
      if (registered) globalShortcut.unregister(registered)
      registered = accelerator
    }

    combo = next

    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, JSON.stringify({ combo }, null, 2), 'utf8')
    } catch (error) {
      log(`[quick-capture] save failed: ${error.message}`)
    }

    return state()
  }

  function stop() {
    if (registered) globalShortcut.unregister(registered)
    registered = null
  }

  return { get: state, set, start, stop }
}

// Centred, in the upper part of the display the user is working on.
function captureBounds({ height, width, x, y }) {
  return {
    height: CAPTURE_HEIGHT,
    width: CAPTURE_WIDTH,
    x: Math.round(x + (width - CAPTURE_WIDTH) / 2),
    y: Math.round(y + Math.max(0, (height - CAPTURE_HEIGHT) * 0.28))
  }
}

// `?win=capture` tells the renderer to draw the capture form instead of the app.
function captureWindowUrl({ devServer, rendererIndexPath }) {
  const base = devServer ? `${devServer.replace(/\/$/, '')}/` : pathToFileURL(rendererIndexPath).toString()

  return `${base}?win=capture`
}

module.exports = {
  CAPTURE_HEIGHT,
  CAPTURE_WIDTH,
  captureBounds,
  captureWindowUrl,
  comboToAccelerator,
  createCaptureShortcut,
  DEFAULT_COMBO
}
