import { atom } from 'nanostores'

import { chatMessageText } from '@/lib/chat-messages'
import { persistBoolean, persistString, storedBoolean, storedString } from '@/lib/storage'

import { $messages } from './session'

const SIZE_KEY = 'hermes.desktop.readerSize'
const WIDE_KEY = 'hermes.desktop.readerWide'

/** The size of type in px; null follows the width of the window. */
export const $readerSize = atom<null | number>(Number(storedString(SIZE_KEY)) || null)
/** The whole window instead of a column. */
export const $readerWide = atom(storedBoolean(WIDE_KEY, false))

$readerSize.subscribe(size => persistString(SIZE_KEY, size ? String(size) : null))
$readerWide.subscribe(wide => persistBoolean(WIDE_KEY, wide))

/** Closes the reader that is open now. While it is set, the window's other shortcuts rest. */
export const $closeReader = atom<(() => void) | null>(null)

export interface ReaderPage {
  /** An answer of a chat: with formulas and media, as the chat draws them */
  chat?: boolean
  text: string
  title: string
}

/** A text opened from the chat or a file. Notes and feed items keep a reader of their own: they have neighbours. */
export const $readerPage = atom<null | ReaderPage>(null)

/** A title for a text without one: its first heading, or else its first line. */
export function readerTitle(text: string): string {
  const lines = text.split('\n').filter(line => line.trim())
  const line = lines.find(candidate => /^#{1,6}\s/.test(candidate)) ?? lines[0] ?? ''

  return line
    .replace(/^[#>\s]+/, '')
    .replace(/[*_`]/g, '')
    .trim()
    .slice(0, 120)
}

export const readAnswer = (text: string) => $readerPage.set({ chat: true, text, title: readerTitle(text) })

/** What the shortcut opens: the page that has a text open (a note, a feed item) says so while it is there. */
const sources: (() => void)[] = []

export function offerToRead(open: () => void): () => void {
  sources.push(open)

  return () => void sources.splice(sources.indexOf(open), 1)
}

/** The shortcut: close the reader, or open what is on the screen, or else the last answer of the chat. */
export function toggleReader() {
  const close = $closeReader.get()

  if (close) {
    return close()
  }

  const open = sources.at(-1)

  if (open) {
    return open()
  }

  const answer = $messages.get().findLast(message => message.role === 'assistant' && chatMessageText(message).trim())

  if (answer) {
    readAnswer(chatMessageText(answer))
  }
}
