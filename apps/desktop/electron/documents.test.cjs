const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { openDocumentForIpc } = require('./documents.cjs')

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-documents-')))

test.after(() => fs.rmSync(dir, { force: true, recursive: true }))

const file = name => {
  fs.writeFileSync(path.join(dir, name), 'x')

  return path.join(dir, name)
}

test('opens documents and nothing else, also behind a link', async () => {
  const opened = []

  const shell = {
    openPath: async target => {
      opened.push(target)

      return ''
    }
  }

  const bill = file('Счёт.PDF')
  const program = file('run.command')

  await openDocumentForIpc(bill, { shell })
  await assert.rejects(openDocumentForIpc(program, { shell }), /Only documents/)
  fs.symlinkSync(program, path.join(dir, 'link.pdf'))
  await assert.rejects(openDocumentForIpc(path.join(dir, 'link.pdf'), { shell }), /Only documents/)
  await assert.rejects(openDocumentForIpc(path.join(dir, 'missing.pdf'), { shell }))
  assert.deepEqual(opened, [bill])
})

test('says why a document did not open', async () => {
  await assert.rejects(
    openDocumentForIpc(file('a.docx'), { shell: { openPath: async () => 'No program for it' } }),
    /No program/
  )
})
