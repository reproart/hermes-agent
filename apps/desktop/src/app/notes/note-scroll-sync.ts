import { type RefObject, useCallback, useEffect, useRef } from 'react'

import {
  editorScrollForLine,
  lineAtEditorScroll,
  lineAtPreviewScroll,
  type PreviewBox,
  previewScrollForLine
} from '@/lib/scroll-sync'

const MIRRORED_STYLES = [
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'paddingLeft',
  'paddingRight',
  'tabSize',
  'textIndent',
  'textTransform',
  'wordSpacing'
] as const

export interface EditorMetrics {
  offsets: number[]
  total: number
}

/**
 * Pixel offset of every source line inside a textarea, wrapped lines included. A hidden copy of
 * the textarea (same font, padding and width, `pre-wrap`) holds one block per source line; the
 * browser lays it out exactly as it lays out the textarea, and each block's top is read back.
 */
export function measureEditor(textarea: HTMLTextAreaElement, text: string): EditorMetrics {
  const style = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')

  for (const name of MIRRORED_STYLES) {
    mirror.style[name] = style[name]
  }

  Object.assign(mirror.style, {
    boxSizing: 'border-box',
    height: 'auto',
    left: '-99999px',
    overflowWrap: 'break-word',
    paddingBottom: style.paddingBottom,
    paddingTop: style.paddingTop,
    position: 'absolute',
    top: '0',
    visibility: 'hidden',
    whiteSpace: 'pre-wrap',
    width: `${textarea.clientWidth}px`
  })

  const lines = text.split('\n')
  const fragment = document.createDocumentFragment()

  for (const line of lines) {
    const row = document.createElement('div')

    // An empty line still takes a row; a zero-width space gives it one.
    row.textContent = line === '' ? '\u200b' : line
    fragment.appendChild(row)
  }

  mirror.appendChild(fragment)
  document.body.appendChild(mirror)

  const offsets = Array.from(mirror.children, child => (child as HTMLElement).offsetTop)
  const total = mirror.scrollHeight

  document.body.removeChild(mirror)

  return { offsets, total }
}

/** Preview boxes of every `[data-line]` block inside `container` (which must be positioned). */
export function measurePreview(container: HTMLElement): PreviewBox[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-line]'), element => ({
    height: element.offsetHeight,
    lines: Number(element.dataset.lines) || 1,
    start: Number(element.dataset.line) || 0,
    top: element.offsetTop
  }))
}

interface Options {
  editorRef: RefObject<HTMLTextAreaElement | null>
  enabled: boolean
  previewRef: RefObject<HTMLElement | null>
  /** Re-measure when this changes (the note's text). */
  text: string
}

const REMEASURE_MS = 120
const PROGRAMMATIC_TOLERANCE_PX = 2

/**
 * Keeps an editor and its preview showing the same text while either is scrolled. Both ways: the
 * element the user scrolls drives the other, and a scroll we caused ourselves is recognised by
 * its position (not a flag that could get stuck) so it does not bounce back. Typing and moving
 * the caret need nothing extra: the browser scrolls the textarea to the caret, and that scroll
 * flows through the same path. Without line markers in the preview it falls back to proportion.
 */
export function useScrollSync({ editorRef, enabled, previewRef, text }: Options) {
  const metrics = useRef<EditorMetrics>({ offsets: [], total: 0 })
  const boxes = useRef<PreviewBox[]>([])
  const caused = useRef<{ editor?: number; preview?: number }>({})

  const remeasure = useCallback(() => {
    const editor = editorRef.current
    const preview = previewRef.current

    if (editor) {
      metrics.current = measureEditor(editor, editor.value)
    }

    if (preview) {
      boxes.current = measurePreview(preview)
    }
  }, [editorRef, previewRef])

  // Re-measure shortly after the text changes and whenever either pane is resized.
  useEffect(() => {
    if (!enabled) {
      return
    }

    const timer = window.setTimeout(remeasure, REMEASURE_MS)

    return () => window.clearTimeout(timer)
  }, [enabled, remeasure, text])

  useEffect(() => {
    const editor = editorRef.current
    const preview = previewRef.current

    if (!enabled || !editor || !preview) {
      return
    }

    remeasure()

    const observer = new ResizeObserver(() => remeasure())

    observer.observe(editor)
    observer.observe(preview)

    return () => observer.disconnect()
  }, [editorRef, enabled, previewRef, remeasure])

  const setScroll = (element: HTMLElement, side: 'editor' | 'preview', top: number) => {
    if (Math.abs(element.scrollTop - top) <= 0.5) {
      return
    }

    element.scrollTop = top
    // Remember where the browser actually put it (it clamps at the ends), to recognise our own event.
    caused.current[side] = element.scrollTop
  }

  const isOurs = (element: HTMLElement, side: 'editor' | 'preview') => {
    const expected = caused.current[side]

    if (expected !== undefined && Math.abs(element.scrollTop - expected) <= PROGRAMMATIC_TOLERANCE_PX) {
      caused.current[side] = undefined

      return true
    }

    caused.current[side] = undefined

    return false
  }

  const onEditorScroll = useCallback(() => {
    const editor = editorRef.current
    const preview = previewRef.current

    if (!enabled || !editor || !preview || isOurs(editor, 'editor')) {
      return
    }

    if (boxes.current.length === 0 || metrics.current.offsets.length === 0) {
      const range = Math.max(1, editor.scrollHeight - editor.clientHeight)

      setScroll(
        preview,
        'preview',
        (editor.scrollTop / range) * Math.max(0, preview.scrollHeight - preview.clientHeight)
      )

      return
    }

    const { offsets, total } = metrics.current

    setScroll(
      preview,
      'preview',
      previewScrollForLine(boxes.current, lineAtEditorScroll(offsets, total, editor.scrollTop))
    )
  }, [editorRef, enabled, previewRef])

  const onPreviewScroll = useCallback(() => {
    const editor = editorRef.current
    const preview = previewRef.current

    if (!enabled || !editor || !preview || isOurs(preview, 'preview')) {
      return
    }

    if (boxes.current.length === 0 || metrics.current.offsets.length === 0) {
      const range = Math.max(1, preview.scrollHeight - preview.clientHeight)

      setScroll(editor, 'editor', (preview.scrollTop / range) * Math.max(0, editor.scrollHeight - editor.clientHeight))

      return
    }

    const { offsets, total } = metrics.current

    setScroll(
      editor,
      'editor',
      editorScrollForLine(offsets, total, lineAtPreviewScroll(boxes.current, preview.scrollTop))
    )
  }, [editorRef, enabled, previewRef])

  return { onEditorScroll, onPreviewScroll, remeasure }
}
