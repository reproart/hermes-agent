import { useStore } from '@nanostores/react'
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { createPortal } from 'react-dom'

import { titlebarControlsPosition } from '@/app/shell/titlebar'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { findInText, showBlock, stepSize, topBlock } from '@/lib/reader'
import { cn } from '@/lib/utils'
import { $closeReader, $readerPage, $readerSize, $readerWide } from '@/store/reader'
import { $connection } from '@/store/session'

import { MarkdownTextContent } from './assistant-ui/markdown-text'
import { CompactMarkdown } from './chat/compact-markdown'

const AUTO_SIZE = 'clamp(16px, 1.25vw, 24px)'

const onResize = (notify: () => void) => {
  window.addEventListener('resize', notify)

  return () => window.removeEventListener('resize', notify)
}

const fillsScreen = () => window.innerWidth >= window.screen.width && window.innerHeight >= window.screen.height

function paint(matches: Range[], current?: Range) {
  if (typeof Highlight === 'undefined') {
    return
  }

  CSS.highlights.set('reader-match', new Highlight(...matches))
  CSS.highlights.set('reader-current', new Highlight(...(current ? [current] : [])))
}

interface ReaderProps {
  /** The drawn text; nothing while it is being read */
  children: ReactNode
  /** Below the text and not a part of it: what else there is to read */
  footer?: ReactNode
  /** Another text starts at its top */
  id: string
  onBack?: () => void
  /** `block` is where the reader was, for the page below to show the same place */
  onClose: (block: number) => void
  onNext?: () => void
  onPrev?: () => void
  onTextClick?: (event: ReactMouseEvent) => void
  startAt?: number
  title: string
}

/**
 * Nothing but the text on the whole window, in a column of a comfortable width and a larger type, like a book reader.
 * The page below is not changed. After the reading mode of Rebox (github.com/reproart/rebox).
 */
export function Reader({
  children,
  footer,
  id,
  onBack,
  onClose,
  onNext,
  onPrev,
  onTextClick,
  startAt = 0,
  title
}: ReaderProps) {
  const copy = useI18n().t.reader
  const connection = useStore($connection)
  const size = useStore($readerSize)
  const wide = useStore($readerWide)
  const fullscreen = useSyncExternalStore(onResize, fillsScreen, () => false) || Boolean(connection?.isFullscreen)
  const scroller = useRef<HTMLDivElement>(null)
  const textBox = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [headings, setHeadings] = useState<HTMLElement[]>([])
  const [contentsOpen, setContentsOpen] = useState(false)
  const [activeHeading, setActiveHeading] = useState(0)
  const [query, setQuery] = useState<null | string>(null)
  const [matches, setMatches] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)

  const ready = Boolean(children)

  const close = useCallback(
    () => onClose(scroller.current && textBox.current ? topBlock(scroller.current, textBox.current) : 0),
    [onClose]
  )

  // The page below neither takes the keyboard nor hears its shortcuts.
  useEffect(() => {
    $closeReader.set(close)

    return () => $closeReader.set(null)
  }, [close])

  useEffect(() => {
    const page = document.getElementById('root')
    const focused = document.activeElement

    page?.setAttribute('inert', '')
    scroller.current?.focus({ preventScroll: true })

    return () => {
      page?.removeAttribute('inert')

      if (focused instanceof HTMLElement && focused.isConnected) {
        focused.focus({ preventScroll: true })
      }
    }
  }, [])

  const placed = useRef<null | string>(null)

  useLayoutEffect(() => {
    if (ready && placed.current !== id && scroller.current && textBox.current) {
      // Only the first text continues a place of the page below.
      showBlock(scroller.current, textBox.current, placed.current === null ? startAt : 0)
      placed.current = id
    }
  }, [id, ready, startAt])

  // The text can be drawn in steps and change under the reader: headings and finds follow what is drawn.
  const [drawn, setDrawn] = useState(0)

  useEffect(() => {
    const box = textBox.current

    if (!box) {
      return
    }

    const observer = new MutationObserver(() => setDrawn(count => count + 1))

    observer.observe(box, { characterData: true, childList: true, subtree: true })

    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setHeadings([...(textBox.current?.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6') ?? [])])
  }, [drawn, id, ready])

  useEffect(() => {
    setMatches(query && textBox.current ? findInText(textBox.current, query) : [])
    setCurrent(0)
  }, [drawn, id, query])

  useEffect(() => {
    const range = matches[current]
    const box = scroller.current

    paint(matches, range)

    if (range && box) {
      const at = range.getBoundingClientRect()
      const view = box.getBoundingClientRect()

      if (at.top < view.top + 40 || at.bottom > view.bottom - 40) {
        box.scrollTop += at.top - view.top - view.height / 3
      }
    }
  }, [current, matches])

  useEffect(() => () => paint([]), [])

  const followScroll = useCallback(() => {
    const box = scroller.current

    if (box) {
      const atEnd = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2
      const top = box.getBoundingClientRect().top + 60
      const below = headings.findIndex(heading => heading.getBoundingClientRect().top > top)

      setActiveHeading(atEnd || below === -1 ? headings.length - 1 : Math.max(0, below - 1))
    }
  }, [headings])

  useEffect(() => {
    if (contentsOpen) {
      followScroll()
    }
  }, [contentsOpen, followScroll])

  // Another size or width moves the lines: the same block stays on top.
  const kept = useRef<null | number>(null)

  const keepPlace = (change: () => void) => {
    kept.current = scroller.current && textBox.current ? topBlock(scroller.current, textBox.current) : null
    change()
  }

  useLayoutEffect(() => {
    if (kept.current !== null && scroller.current && textBox.current) {
      showBlock(scroller.current, textBox.current, kept.current)
      kept.current = null
    }
  }, [size, wide])

  // A step from the automatic size starts at the one on the screen now.
  const resize = (direction: -1 | 1) =>
    keepPlace(() => {
      const shown = textBox.current ? parseFloat(getComputedStyle(textBox.current).fontSize) : NaN

      $readerSize.set(stepSize(size ?? (shown || 17), direction))
    })

  const openSearch = () => {
    setQuery(before => before ?? '')
    requestAnimationFrame(() => searchInput.current?.select())
  }

  const closeSearch = () => {
    setQuery(null)
    scroller.current?.focus({ preventScroll: true })
  }

  const stepMatch = (direction: -1 | 1) =>
    matches.length && setCurrent((current + direction + matches.length) % matches.length)

  // Most of the window: a few lines of the page before stay in sight.
  const turnPage = (direction: -1 | 1) =>
    scroller.current?.scrollBy({ behavior: 'smooth', top: scroller.current.clientHeight * 0.9 * direction })

  const onKey = (event: KeyboardEvent) => {
    // Nothing below may answer: Escape would close the note, a letter would refresh its list.
    event.stopPropagation()

    if (event.defaultPrevented) {
      return
    }

    const inSearch = event.target === searchInput.current
    const modified = event.metaKey || event.ctrlKey || event.altKey

    const run =
      event.key === 'Escape'
        ? query !== null
          ? closeSearch
          : contentsOpen
            ? () => setContentsOpen(false)
            : close
        : (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.code === 'KeyF'
          ? openSearch
          : inSearch && event.key === 'Enter'
            ? () => stepMatch(event.shiftKey ? -1 : 1)
            : inSearch || modified || event.shiftKey
              ? undefined
              : event.key === 'ArrowLeft'
                ? onPrev
                : event.key === 'ArrowRight'
                  ? onNext
                  : event.key === 'ArrowDown'
                    ? () => turnPage(1)
                    : event.key === 'ArrowUp'
                      ? () => turnPage(-1)
                      : undefined

    if (run) {
      event.preventDefault()
      run()
    }
  }

  const latestKey = useRef(onKey)
  latestKey.current = onKey

  useEffect(() => {
    const listen = (event: KeyboardEvent) => latestKey.current(event)

    window.addEventListener('keydown', listen, { capture: true })

    return () => window.removeEventListener('keydown', listen, { capture: true })
  }, [])

  // A click on the empty field beside the text turns the page: on the right forward, on the left back.
  const onFieldClick = (event: ReactMouseEvent) => {
    const box = scroller.current

    if (
      !box ||
      !(event.target as HTMLElement).hasAttribute('data-reader-field') ||
      event.detail > 1 ||
      contentsOpen ||
      query !== null ||
      window.getSelection()?.isCollapsed === false ||
      // The scrollbar belongs to the field as well.
      event.clientX > box.getBoundingClientRect().left + box.clientWidth
    ) {
      return
    }

    turnPage(event.clientX > box.getBoundingClientRect().left + box.clientWidth / 2 ? 1 : -1)
  }

  const tool = (label: string, icon: ReactNode, onClick: (() => void) | undefined, pressed?: boolean) => (
    <Button
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'shrink-0 [-webkit-app-region:no-drag]',
        pressed ? 'text-primary' : 'text-(--ui-text-tertiary) hover:text-foreground'
      )}
      disabled={!onClick}
      onClick={onClick}
      size="icon-xs"
      title={label}
      variant="ghost"
    >
      {typeof icon === 'string' ? <Codicon name={icon} size="0.875rem" /> : icon}
    </Button>
  )

  const topLevel = Math.min(...headings.map(heading => Number(heading.tagName[1])))

  // Above the window with its title bar and Settings, below the setup's menus and dialogs.
  return createPortal(
    <div
      aria-label={title}
      aria-modal
      className="fixed inset-0 z-[120] flex flex-col bg-(--ui-chat-surface-background) text-foreground"
      role="dialog"
    >
      <header
        className="flex h-[34px] shrink-0 items-center gap-1 [-webkit-app-region:drag]"
        style={{
          paddingLeft: titlebarControlsPosition(connection?.windowButtonPosition, fullscreen).left,
          paddingRight: (connection?.nativeOverlayWidth ?? 0) || 12
        }}
      >
        {onBack && tool(copy.back, 'reply', onBack)}
        {tool(
          copy.contents,
          'list-tree',
          headings.length ? () => setContentsOpen(!contentsOpen) : undefined,
          contentsOpen
        )}
        {(onPrev || onNext) && tool(copy.previous, 'arrow-left', onPrev)}
        {(onPrev || onNext) && tool(copy.next, 'arrow-right', onNext)}
        <span className="min-w-0 flex-1 truncate px-3 text-center text-xs text-(--ui-text-tertiary)">{title}</span>
        {size !== null && (
          <Button
            className="[-webkit-app-region:no-drag]"
            onClick={() => keepPlace(() => $readerSize.set(null))}
            size="xs"
            title={copy.autoHint}
            variant="text"
          >
            {copy.auto}
          </Button>
        )}
        {tool(copy.smaller, <span className="text-[0.6875rem] font-medium">A−</span>, () => resize(-1))}
        {tool(copy.larger, <span className="text-[0.8125rem] font-medium">A+</span>, () => resize(1))}
        {tool(copy.wide, 'arrow-both', () => keepPlace(() => $readerWide.set(!wide)), wide)}
        {tool(copy.search, 'search', query === null ? openSearch : closeSearch, query !== null)}
        {tool(`${copy.close} · Esc`, 'screen-normal', close)}
      </header>

      <div className="relative min-h-0 flex-1">
        {contentsOpen && (
          <nav
            aria-label={copy.contents}
            className="absolute inset-y-0 left-0 z-10 w-72 max-w-[80%] overflow-y-auto border-r border-(--ui-stroke-tertiary) bg-(--ui-chat-surface-background) py-2 shadow-lg"
          >
            {headings.map((heading, n) => (
              <button
                aria-current={n === activeHeading || undefined}
                className={cn(
                  'block w-full truncate py-1 pr-3 text-left text-[0.8125rem] hover:bg-(--chrome-action-hover)',
                  n === activeHeading ? 'font-semibold text-primary' : 'text-(--ui-text-secondary)'
                )}
                key={n}
                onClick={() => {
                  setContentsOpen(false)
                  heading.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  scroller.current?.focus({ preventScroll: true })
                }}
                style={{ paddingLeft: `${1 + (Number(heading.tagName[1]) - topLevel) * 0.875}rem` }}
                type="button"
              >
                {heading.textContent}
              </button>
            ))}
          </nav>
        )}

        {query !== null && (
          <div className="absolute top-2 right-6 z-20 flex items-center gap-1 rounded-md border border-(--ui-stroke-tertiary) bg-(--ui-chat-bubble-background) p-1 shadow-md">
            <Input
              aria-label={copy.search}
              autoFocus
              className="h-7 w-48 text-xs"
              onChange={event => setQuery(event.target.value)}
              placeholder={copy.search}
              ref={searchInput}
              value={query}
            />
            <span className="min-w-14 text-center text-xs text-(--ui-text-tertiary)" role="status">
              {query.trim() && (matches.length ? `${current + 1} / ${matches.length}` : copy.nothing)}
            </span>
            {tool(copy.previousMatch, 'chevron-up', matches.length ? () => stepMatch(-1) : undefined)}
            {tool(copy.nextMatch, 'chevron-down', matches.length ? () => stepMatch(1) : undefined)}
            {tool(copy.closeSearch, 'close', closeSearch)}
          </div>
        )}

        <div
          className="scrollbar-dt h-full overflow-y-auto outline-none"
          data-reader-field=""
          onClick={onFieldClick}
          onScroll={contentsOpen ? followScroll : undefined}
          ref={scroller}
          tabIndex={-1}
        >
          {/* The width is in em, so a larger type keeps the number of letters in a line. */}
          <div
            className={cn('reader-text mx-auto px-8 pt-6', footer ? 'pb-6' : 'pb-24')}
            data-reader-field=""
            data-selectable-text="true"
            onClick={onTextClick}
            ref={textBox}
            style={{ fontSize: size ? `${size}px` : AUTO_SIZE, maxWidth: wide ? undefined : '44em' }}
          >
            {children || <p className="text-(--ui-text-tertiary)">{copy.loading}</p>}
          </div>
          {ready && footer && (
            <div
              className="mx-auto px-8 pb-24"
              style={{ maxWidth: wide ? undefined : `calc(44 * ${size ? `${size}px` : AUTO_SIZE})` }}
            >
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

/** The reader of an answer or a file, wherever it was opened from. */
export function ReaderPageOverlay() {
  const page = useStore($readerPage)
  const close = useCallback(() => $readerPage.set(null), [])

  return (
    page && (
      <Reader id={page.text} onClose={close} title={page.title}>
        {page.chat ? <MarkdownTextContent isRunning={false} text={page.text} /> : <CompactMarkdown text={page.text} />}
      </Reader>
    )
  )
}
