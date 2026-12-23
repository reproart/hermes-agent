'use strict'

/**
 * Open a document the search found. The renderer names the path, so only document files are opened: `shell.openPath`
 * would just as well start a program.
 */

const path = require('node:path')
const { resolveReadableFileForIpc } = require('./hardening.cjs')

const DOCUMENT_EXTENSIONS = new Set(['.docx', '.markdown', '.md', '.pdf', '.txt', '.xlsx'])

async function openDocumentForIpc(filePath, { fs, shell }) {
  const { realPath } = await resolveReadableFileForIpc(filePath, { fs, purpose: 'Open document' })

  if (!DOCUMENT_EXTENSIONS.has(path.extname(realPath).toLowerCase())) {
    throw new Error('Only documents can be opened.')
  }

  const error = await shell.openPath(realPath)

  if (error) throw new Error(error)
}

module.exports = { openDocumentForIpc }
