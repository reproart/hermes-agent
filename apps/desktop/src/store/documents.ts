import { atom } from 'nanostores'

import { getDocumentsStatus, saveDocumentFolders } from '@/hermes'
import type { DocumentsStatus } from '@/types/hermes'

/** The folders whose documents are searchable, and how far reading them has come. */
export const $documents = atom<DocumentsStatus | null>(null)

const POLL_MS = 1_500
let timer: ReturnType<typeof setTimeout> | undefined

function track(status: DocumentsStatus) {
  clearTimeout(timer)
  $documents.set(status)

  if (status.running) {
    timer = setTimeout(() => void loadDocuments().catch(() => undefined), POLL_MS)
  }
}

export const loadDocuments = async () => track(await getDocumentsStatus())

const saveFolders = async (folders: string[]) => track(await saveDocumentFolders(folders))

const chosen = () => ($documents.get()?.folders ?? []).map(folder => folder.path)

export const removeDocumentFolder = (path: string) => saveFolders(chosen().filter(folder => folder !== path))

/** Ask for folders and add them. */
export async function addDocumentFolders(title: string) {
  const picked = await window.hermesDesktop.selectPaths({ directories: true, title })

  if (picked.length) {
    await saveFolders([...new Set([...chosen(), ...picked])])
  }
}
