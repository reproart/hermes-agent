'use strict'

/**
 * Restore a whole backup from inside the app.
 *
 * The app's own servers keep chats, schedules and settings open, so they are stopped first, and nothing may start one
 * again until `hermes import` is done: `gate.wait()` is awaited wherever a server is launched. The command itself stops
 * and restarts the messaging gateways and saves the current state (`--safely`).
 */

const fs = require('node:fs')
const path = require('node:path')

const OUTPUT_KEPT = 4000

function createRestoreGate() {
  let running = null

  return {
    busy: () => running !== null,
    wait: async () => {
      while (running) await running
    },
    hold(work) {
      if (running) throw new Error('A restore is already running.')

      const result = work()

      running = result.then(
        () => undefined,
        () => undefined
      )
      void running.then(() => {
        running = null
      })

      return result
    }
  }
}

/** The path of a zip file, or an error for anything else (the renderer names it). */
async function checkArchive(archive, fsImpl = fs) {
  const file = path.resolve(String(archive || ''))

  if (path.extname(file).toLowerCase() !== '.zip') throw new Error('Not a backup file.')

  const stat = await fsImpl.promises.stat(file)

  if (!stat.isFile()) throw new Error('Not a backup file.')

  return file
}

/** The last thing the command said was wrong, else its last line. */
function reasonFrom(output) {
  const lines = output.split(/\r?\n/).map(line => line.trim())

  return (
    lines
      .findLast(line => line.startsWith('Error:'))
      ?.slice(6)
      .trim() ||
    lines.findLast(Boolean) ||
    ''
  )
}

function runImport(launch, archive, { log, spawn }) {
  return new Promise(resolve => {
    let output = ''
    const child = spawn(launch.command, launch.args(['import', archive, '--force', '--safely']), launch.options)

    const keep = chunk => {
      output = (output + chunk).slice(-OUTPUT_KEPT)
      log(chunk)
    }

    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    child.once('error', error => resolve({ error: error.message, ok: false }))
    child.once('close', code => resolve(code === 0 ? { ok: true } : { error: reasonFrom(output), ok: false }))
  })
}

async function restoreBackup(archive, { gate, launch, log, spawn, stopBackends }) {
  const file = await checkArchive(archive)

  return gate.hold(async () => {
    await stopBackends()

    return runImport(await launch(), file, { log, spawn })
  })
}

module.exports = { checkArchive, createRestoreGate, reasonFrom, restoreBackup }
