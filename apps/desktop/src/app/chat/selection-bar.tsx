import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { IconAction } from '@/components/icon-action'
import { useI18n } from '@/i18n'
import { domToMarkdown } from '@/lib/dom-to-markdown'
import { quote } from '@/lib/lookup'
import { modelAuthor } from '@/lib/note-authors'
import { saveAnswerToNotes } from '@/store/direction-notes'
import { lookUp } from '@/store/lookup'
import { notify, notifyError } from '@/store/notifications'
import { $activeGatewayProfile, normalizeProfileKey } from '@/store/profile'
import { $currentModel } from '@/store/session'

import { requestComposerInsert } from './composer/focus'

const ANSWER = '[data-slot="aui_assistant-message-content"]'
const HEIGHT = 32
const WIDTH = 100
const GAP = 6

interface Selected {
  left: number
  markdown: string
  text: string
  top: number
}

const answerOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest(ANSWER)

/** The selection when it is words of one answer, and where the bar goes. */
export function readSelection(selection: null | Selection): null | Selected {
  const text = selection?.toString() ?? ''
  const answer = answerOf(selection?.anchorNode ?? null)

  if (!selection || !text.trim() || !answer || answer !== answerOf(selection.focusNode)) {
    return null
  }

  const range = selection.getRangeAt(0)
  const lines = [...range.getClientRects()].filter(line => line.width > 0 && line.height > 0)
  const first = lines[0] ?? range.getBoundingClientRect()
  const last = lines.at(-1) ?? first
  const above = first.top - HEIGHT - GAP

  return {
    left: Math.min(Math.max(8, first.left), window.innerWidth - WIDTH - 8),
    markdown: domToMarkdown(range.cloneContents()) || text,
    text,
    // Below the title bar, or else under the passage.
    top: above >= 40 ? above : last.bottom + GAP
  }
}

/** Beside words selected in an answer: quote them in the message, keep them as a note, look them up on the web. */
export function SelectionBar() {
  const { t } = useI18n()
  const copy = t.lookup
  const profile = normalizeProfileKey(useStore($activeGatewayProfile))
  const [selected, setSelected] = useState<null | Selected>(null)
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const hide = () => setSelected(null)
    // Once the button or the key is up: not while the selection is still being made.
    const read = () => window.setTimeout(() => setSelected(readSelection(window.getSelection())), 0)
    const onDown = (event: MouseEvent) => !bar.current?.contains(event.target as Node) && hide()
    const onUp = (event: Event) => !bar.current?.contains(event.target as Node) && read()
    const onChange = () => window.getSelection()?.isCollapsed && hide()

    document.addEventListener('mouseup', onUp)
    document.addEventListener('keyup', onUp)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('selectionchange', onChange)
    // It belongs to where the words were on the screen.
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)

    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('selectionchange', onChange)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])

  if (!selected) {
    return null
  }

  const done = () => {
    window.getSelection()?.removeAllRanges()
    setSelected(null)
  }

  const save = () => {
    void saveAnswerToNotes(
      profile,
      selected.markdown,
      t.directionNotes.chooseTitle,
      modelAuthor($currentModel.get())
    ).then(
      saved =>
        saved &&
        notify({
          action: {
            label: t.assistant.thread.revealNote,
            onClick: () => void window.hermesDesktop.notes.reveal(saved.path)
          },
          durationMs: 6_000,
          kind: 'success',
          message: saved.name,
          title: t.assistant.thread.savedToNotes
        }),
      err => notifyError(err, t.assistant.thread.saveToNotesFailed)
    )
    done()
  }

  return createPortal(
    <div
      aria-label={copy.selected}
      className="fixed z-40 flex items-center gap-1 rounded-lg border border-(--ui-stroke-tertiary) bg-(--ui-chat-bubble-background) px-1 shadow-md [-webkit-app-region:no-drag]"
      // A click must not take the selection away before it is read.
      onMouseDown={event => event.preventDefault()}
      ref={bar}
      role="toolbar"
      style={{ height: HEIGHT, left: selected.left, top: selected.top }}
    >
      <IconAction
        icon="reply"
        label={copy.reply}
        onClick={() => {
          requestComposerInsert(quote(selected.text), { room: true, target: 'main' })
          done()
        }}
      />
      <IconAction icon="markdown" label={copy.note} onClick={save} />
      <IconAction
        icon="search"
        label={copy.search}
        onClick={() => {
          void lookUp(selected.text)
          done()
        }}
      />
    </div>,
    document.body
  )
}
