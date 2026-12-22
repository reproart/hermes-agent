const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const {
  CAPTURE_HEIGHT,
  CAPTURE_WIDTH,
  captureBounds,
  captureWindowUrl,
  comboToAccelerator,
  createCaptureShortcut,
  DEFAULT_COMBO
} = require('./quick-capture.cjs')

// The system side: some shortcuts belong to other programs.
function fakeShortcuts(taken = []) {
  const held = new Map()

  return {
    held,
    register(accelerator, handler) {
      if (taken.includes(accelerator)) return false
      held.set(accelerator, handler)

      return true
    },
    unregister: accelerator => held.delete(accelerator)
  }
}

function setup(taken) {
  const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-capture-')), 'quick-capture.json')
  const globalShortcut = fakeShortcuts(taken)
  const create = () => createCaptureShortcut({ filePath, globalShortcut, onPress: () => {} })

  return { create, filePath, held: globalShortcut.held }
}

test('combos become Electron accelerators', () => {
  assert.equal(comboToAccelerator('alt+shift+space'), 'Alt+Shift+Space')
  assert.equal(comboToAccelerator('mod+shift+k'), 'CommandOrControl+Shift+K')
  assert.equal(comboToAccelerator('ctrl+`'), 'Control+`')
  assert.equal(comboToAccelerator('f5'), 'F5')
})

test('keys needed for typing are never taken from other programs', () => {
  for (const combo of ['a', 'shift+a', 'shift+space', 'enter', '', 'mod', 'mod+escape', 'hyper+a', null, undefined, 5]) {
    assert.equal(comboToAccelerator(combo), null, String(combo))
  }
})

test('the default is registered on a first run and is a valid shortcut', () => {
  const { create, held } = setup()

  assert.deepEqual(create().start(), { active: true, combo: DEFAULT_COMBO, defaultCombo: DEFAULT_COMBO })
  assert.deepEqual([...held.keys()], [comboToAccelerator(DEFAULT_COMBO)])
})

test('a new shortcut replaces the old one and survives a restart', () => {
  const { create, held } = setup()
  const shortcut = create()

  shortcut.start()
  assert.equal(shortcut.set('mod+shift+j').error, undefined)
  assert.deepEqual([...held.keys()], ['CommandOrControl+Shift+J'])

  shortcut.stop()
  assert.equal(held.size, 0)
  assert.equal(create().start().combo, 'mod+shift+j')
})

test('a refused shortcut leaves the current one working', () => {
  const { create, held } = setup(['CommandOrControl+Shift+J'])
  const shortcut = create()

  shortcut.start()
  assert.equal(shortcut.set('mod+shift+j').error, 'taken')
  assert.equal(shortcut.set('a').error, 'invalid')
  assert.deepEqual(shortcut.get(), { active: true, combo: DEFAULT_COMBO, defaultCombo: DEFAULT_COMBO })
  assert.equal(held.size, 1)
})

test('turning it off frees the keys and stays off', () => {
  const { create, held } = setup()
  const shortcut = create()

  shortcut.start()
  shortcut.set(null)
  assert.equal(held.size, 0)
  assert.deepEqual(create().start(), { active: false, combo: null, defaultCombo: DEFAULT_COMBO })
})

test('a shortcut owned by another program is reported, not hidden', () => {
  const { create } = setup([comboToAccelerator(DEFAULT_COMBO)])

  assert.equal(create().start().active, false)
})

test('a damaged file falls back to the default', () => {
  const { create, filePath } = setup()

  fs.writeFileSync(filePath, '{"combo": "a"}')
  assert.equal(create().start().combo, DEFAULT_COMBO)
})

test('the window is centred on the display it opens on', () => {
  const area = { height: 900, width: 1600, x: 1920, y: 40 }
  const bounds = captureBounds(area)

  assert.equal(bounds.x + CAPTURE_WIDTH / 2, area.x + area.width / 2)
  assert.ok(bounds.y >= area.y && bounds.y + CAPTURE_HEIGHT <= area.y + area.height)
})

test('the flag is in the query, where the renderer reads it', () => {
  assert.equal(captureWindowUrl({ devServer: 'http://127.0.0.1:5174/' }), 'http://127.0.0.1:5174/?win=capture')
  assert.match(captureWindowUrl({ rendererIndexPath: '/x/index.html' }), /^file:.*index\.html\?win=capture$/)
})
