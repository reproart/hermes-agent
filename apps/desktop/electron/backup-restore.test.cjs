const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { checkArchive, createRestoreGate, reasonFrom, restoreBackup } = require('./backup-restore.cjs')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-restore-'))
const archive = path.join(dir, 'copy.zip')

fs.writeFileSync(archive, 'zip')
test.after(() => fs.rmSync(dir, { force: true, recursive: true }))

function setup() {
  const steps = []
  const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), stdout: new EventEmitter() })
  const gate = createRestoreGate()

  return {
    child,
    gate,
    options: {
      gate,
      launch: async () => ({ args: args => ['-m', 'hermes', ...args], command: 'python', options: {} }),
      log: () => {},
      spawn: (command, args) => {
        steps.push([command, ...args].join(' '))

        return child
      },
      stopBackends: async () => steps.push('stopped')
    },
    steps
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('servers are stopped first and none starts until the import is over', async () => {
  const { child, gate, options, steps } = setup()
  const done = restoreBackup(archive, options)

  while (steps.length < 2) await tick()
  assert.deepEqual(steps, ['stopped', `python -m hermes import ${archive} --force --safely`])

  let started = false
  const server = gate.wait().then(() => (started = true))

  await tick()
  assert.equal(started, false)
  await assert.rejects(restoreBackup(archive, options), /already running/)

  child.emit('close', 0)
  assert.deepEqual(await done, { ok: true })
  await server
  assert.equal(gate.busy(), false)
})

test('a failed import says why and lets the servers start again', async () => {
  const { child, gate, options, steps } = setup()
  const done = restoreBackup(archive, options)

  while (steps.length < 2) await tick()
  child.stdout.emit('data', 'Importing\nError: no space\n')
  child.stdout.emit('data', 'Starting the gateway\n')
  child.emit('close', 1)

  assert.deepEqual(await done, { error: 'no space', ok: false })
  await gate.wait()
})

test('servers may start again when stopping them failed', async () => {
  const { gate, options } = setup()

  await assert.rejects(
    restoreBackup(archive, { ...options, stopBackends: () => Promise.reject(new Error('stuck')) }),
    /stuck/
  )
  await gate.wait()
})

test('only an existing zip file is accepted', async () => {
  fs.mkdirSync(path.join(dir, 'folder.zip'))
  assert.equal(await checkArchive(archive), archive)
  for (const bad of ['', null, dir, path.join(dir, 'folder.zip'), path.join(dir, 'missing.zip')]) {
    await assert.rejects(checkArchive(bad))
  }
})

test('the reason is the last error line, else the last line', () => {
  assert.equal(reasonFrom('Error: a\nx\nError: b\ny\n'), 'b')
  assert.equal(reasonFrom('one\ntwo\n\n'), 'two')
  assert.equal(reasonFrom(''), '')
})
