import { useStore } from '@nanostores/react'
import { type FormEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { IconAction } from '@/components/icon-action'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { Input } from '@/components/ui/input'
import { readWebPage } from '@/hermes'
import { useI18n } from '@/i18n'
import { FileText, Link, Loader2 } from '@/lib/icons'
import { browserSearch, domainOf, linkTo, quotePage } from '@/lib/lookup'
import { $lookup, closeLookup, lookUp } from '@/store/lookup'
import { notify } from '@/store/notifications'
import type { WebHit } from '@/types/hermes'

import { SKILLS_ROUTE } from '../../routes'
import { requestComposerInsert } from '../composer/focus'

const insert = (text: string) => requestComposerInsert(text, { room: true, target: 'main' })

/**
 * Words of an answer looked up on the web, beside the chat. The user picks what goes into the message, a link or the
 * text of a page; the chat's model is not asked and learns of nothing else.
 */
export function LookupPanel() {
  const copy = useI18n().t.lookup
  const lookup = useStore($lookup)
  const navigate = useNavigate()
  const [query, setQuery] = useState(lookup?.query ?? '')
  const [reading, setReading] = useState<null | string>(null)

  useEffect(() => setQuery(lookup?.query ?? ''), [lookup?.query])

  if (!lookup) {
    return null
  }

  const addText = async (hit: WebHit) => {
    setReading(hit.url)

    const page = await readWebPage(hit.url).catch(() => ({ more: false, text: '' }))

    insert(quotePage(hit.title, hit.url, page.text || hit.text, page.more))

    if (!page.text) {
      notify({ durationMs: 5_000, kind: 'info', message: copy.snippetOnly })
    }

    setReading(null)
  }

  return (
    <aside
      aria-label={copy.title}
      className="flex h-full min-h-0 min-w-0 flex-col border-l border-(--ui-stroke-tertiary) bg-(--ui-chat-surface-background) pt-(--titlebar-height)"
    >
      <header className="flex shrink-0 items-center gap-1 px-3 py-1.5">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{copy.title}</h2>
        <IconAction
          icon="globe"
          label={copy.inBrowser}
          onClick={() => void window.hermesDesktop.openExternal(browserSearch(query.trim() || lookup.query))}
        />
        <IconAction icon="close" label={copy.close} onClick={closeLookup} />
      </header>
      <form
        className="relative shrink-0 px-3 pb-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void lookUp(query)
        }}
      >
        <Input
          aria-label={copy.words}
          className="h-8 pr-8 text-sm"
          onChange={event => setQuery(event.target.value)}
          value={query}
        />
        <span className="absolute top-1 right-4">
          {lookup.busy ? (
            <Loader2 aria-label={copy.searching} className="m-1.5 size-3.5 animate-spin" role="status" />
          ) : (
            <Button aria-label={copy.search} size="icon-xs" title={copy.search} type="submit" variant="ghost">
              <Codicon name="search" size="0.875rem" />
            </Button>
          )}
        </span>
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6" data-selectable-text="true">
        {lookup.setup && (
          <div className="flex flex-col items-start gap-2 text-sm text-(--ui-text-secondary)">
            <p>{copy.setup}</p>
            <Button onClick={() => navigate(SKILLS_ROUTE)} size="xs" variant="secondary">
              {copy.setupOpen}
            </Button>
          </div>
        )}
        {lookup.error && !lookup.setup && (
          <p className="text-sm text-destructive wrap-anywhere">
            {copy.failed} {lookup.error}
          </p>
        )}
        {lookup.hits?.length === 0 && <p className="text-sm text-(--ui-text-tertiary)">{copy.nothing}</p>}
        <ul className="flex flex-col gap-2">
          {lookup.hits?.map(hit => (
            <li className="rounded-lg border border-(--ui-stroke-tertiary) p-2.5" key={hit.url}>
              <h3 className="line-clamp-2 text-sm font-medium">{hit.title || domainOf(hit.url)}</h3>
              <p className="truncate text-xs text-(--ui-text-tertiary)" title={hit.url}>
                {domainOf(hit.url)}
              </p>
              {hit.text && <p className="mt-1 line-clamp-3 text-xs text-(--ui-text-secondary)">{hit.text}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-1">
                <Button onClick={() => insert(linkTo(hit.title, hit.url))} size="xs" variant="secondary">
                  <Link className="size-3" />
                  {copy.addLink}
                </Button>
                <Button disabled={reading !== null} onClick={() => void addText(hit)} size="xs" variant="secondary">
                  {reading === hit.url ? <Loader2 className="size-3 animate-spin" /> : <FileText className="size-3" />}
                  {copy.addText}
                </Button>
                <IconAction
                  icon="link-external"
                  label={copy.open}
                  onClick={() => void window.hermesDesktop.openExternal(hit.url)}
                />
              </div>
            </li>
          ))}
        </ul>
        {Boolean(lookup.hits?.length) && <p className="pt-3 text-xs text-(--ui-text-tertiary)">{copy.hint}</p>}
      </div>
    </aside>
  )
}
