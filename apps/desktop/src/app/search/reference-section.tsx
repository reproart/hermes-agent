import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { getReferenceBooks, saveReferenceFiles } from '@/hermes'
import { useI18n } from '@/i18n'
import { formatBytes } from '@/lib/direction-cards'
import { BookOpen, ExternalLink, Loader2, Trash2 } from '@/lib/icons'
import { notifyError } from '@/store/notifications'
import type { ReferenceBook } from '@/types/hermes'

const LIBRARY_URL = 'https://library.kiwix.org'

/** Reference works without the internet: ZIM files for the agent (plugins/reference). They are not in this search. */
export function ReferenceSection() {
  const { t } = useI18n()
  const r = t.globalSearch.reference
  const [books, setBooks] = useState<null | ReferenceBook[]>(null)
  const [busy, setBusy] = useState(false)

  const report = (err: unknown) => {
    const code = String(err).match(/"code"\s*:\s*"(\w+)"/)?.[1]
    notifyError(code && r.errors[code] ? new Error(r.errors[code]) : err, r.failed)
  }

  useEffect(() => {
    getReferenceBooks()
      .then(({ books: listed }) => setBooks(listed))
      // The list itself is not in question: it can still be changed.
      .catch(() => setBooks([]))
  }, [])

  if (!books) {
    return null
  }

  const save = async (files: string[]) => {
    setBusy(true)

    try {
      setBooks((await saveReferenceFiles(files)).books)
    } catch (err) {
      report(err)
    } finally {
      setBusy(false)
    }
  }

  const add = async () => {
    const picked = await window.hermesDesktop.selectPaths({
      filters: [{ extensions: ['zim'], name: 'ZIM' }],
      title: r.add
    })

    if (picked.length) {
      await save([...new Set([...books.map(book => book.path), ...picked])])
    }
  }

  return (
    <section className="flex flex-col gap-3 border-t border-(--ui-stroke-tertiary) pt-5 text-sm">
      <h2 className="font-semibold">{r.title}</h2>
      <p className="text-(--ui-text-secondary)">{r.intro}</p>
      {books.length > 0 && (
        <ul className="flex flex-col divide-y divide-(--ui-stroke-tertiary)">
          {books.map(book => (
            <li className="flex items-center gap-2 py-1.5" key={book.path}>
              <BookOpen className="size-4 shrink-0 text-(--ui-text-tertiary)" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {book.title || book.id}
                <span className="block text-xs text-(--ui-text-tertiary)">
                  {[
                    book.articles ? r.articles(book.articles) : '',
                    book.date ? r.snapshot(book.date) : '',
                    book.size ? formatBytes(book.size) : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {book.missing && <span className="block text-xs text-destructive">{r.missing}</span>}
                {book.error && <span className="block text-xs text-destructive">{r.errors.damaged}</span>}
                {book.search === false && (
                  <span className="block text-xs text-(--ui-text-tertiary)">{r.titlesOnly}</span>
                )}
              </span>
              <Button
                aria-label={r.remove(book.title || book.id)}
                disabled={busy}
                onClick={() => void save(books.filter(other => other !== book).map(other => other.path))}
                size="icon-xs"
                title={r.remove(book.title || book.id)}
                variant="ghost"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={() => void add().catch(report)} size="sm" variant="outline">
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {busy ? r.opening : r.add}
        </Button>
        <Button onClick={() => void window.hermesDesktop.openExternal(LIBRARY_URL)} size="sm" variant="text">
          {r.get}
          <ExternalLink className="size-3" />
        </Button>
      </div>
    </section>
  )
}
