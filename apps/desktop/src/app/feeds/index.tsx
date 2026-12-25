import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { askAboutFeedItem } from '@/components/chat/ask-about-feed-item'
import { CompactMarkdown } from '@/components/chat/compact-markdown'
import { Reader } from '@/components/reader'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { CopyButton } from '@/components/ui/copy-button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useI18n } from '@/i18n'
import { feedCardDraft } from '@/lib/card-drafts'
import { type FeedItem, feedLabel, filterItems, groupFeeds, itemMarkdown, unreadIn } from '@/lib/feeds'
import { formatLocale, localeDateFormat } from '@/lib/locale-format'
import { quotedFrom } from '@/lib/note-authors'
import { cn } from '@/lib/utils'
import { saveAnswerToNotes } from '@/store/direction-notes'
import {
  $feeds,
  $feedScope,
  $feedSort,
  $feedUnreadOnly,
  addFeed,
  editFeed,
  exportOpml,
  feedErrorMessage,
  importOpml,
  loadFeeds,
  markAllRead,
  openFeedItem,
  removeFeed,
  saveInterests,
  scanFeeds,
  setFeedScope,
  setFeedSort,
  setFeedUnreadOnly
} from '@/store/feeds'
import { beginNewCard } from '@/store/new-card'
import { notify, notifyError } from '@/store/notifications'
import { $feedItemToOpen } from '@/store/open-target'
import { $activeGatewayProfile, $newChatProfile, normalizeProfileKey } from '@/store/profile'
import { offerToRead } from '@/store/reader'

import { useRefreshHotkey } from '../hooks/use-refresh-hotkey'
import { PageSearchShell } from '../page-search-shell'
import type { SetStatusbarItemGroup } from '../shell/statusbar-controls'

/** How long the arrow keys must rest on an item before it is opened (read + page fetched). */
const KEY_OPEN_DELAY_MS = 200

/** Keys typed into a field or a dialog belong to it, not to the list. */
function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || Boolean(target.closest('input, textarea, select, [role="dialog"], [role="menu"]')))
  )
}

const dateFormat = localeDateFormat({ day: 'numeric', month: 'short' })

interface FeedsViewProps extends React.ComponentProps<'section'> {
  setStatusbarItemGroup?: SetStatusbarItemGroup
}

type Panel = 'add' | 'manage' | null

/** The current direction's RSS/Atom feeds: unread items, one at a time, with save-to-notes. */
export function FeedsView({ setStatusbarItemGroup: _setStatusbarItemGroup, ...props }: FeedsViewProps) {
  const copy = useI18n().t.feeds
  const newChatProfile = useStore($newChatProfile)
  const gatewayProfile = useStore($activeGatewayProfile)
  const state = useStore($feeds)
  const scope = useStore($feedScope)
  const unreadOnly = useStore($feedUnreadOnly)
  const sort = useStore($feedSort)
  const [query, setQuery] = useState('')
  const [panel, setPanel] = useState<Panel>(null)
  const [selected, setSelected] = useState<FeedItem | null>(null)
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)

  useEffect(() => {
    setSelected(null)
    void loadFeeds(profile)
  }, [profile])

  useRefreshHotkey(() => void loadFeeds(profile))

  const groups = useMemo(() => groupFeeds(state.feeds), [state.feeds])
  const visible = useMemo(() => filterItems(state.items, query), [query, state.items])
  const scopeUnread = unreadIn(state.feeds, scope)
  const scopeValue = scope.kind === 'all' ? 'all' : scope.kind === 'feed' ? `f:${scope.id}` : `g:${scope.group}`

  const fetchNow = () =>
    void scanFeeds(profile).then(
      result => {
        if (result.errors.length) {
          notify({
            kind: 'warning',
            message: result.errors.map(e => `${e.title}: ${e.error}`).join('\n'),
            title: copy.fetchErrors(result.errors.length)
          })
        } else {
          notify({ durationMs: 3_000, kind: 'success', message: copy.fetchedNew(result.new) })
        }
      },
      err => notifyError(err, copy.loadFailed)
    )

  // Opening an item marks it read and may fetch its page, so while the arrow keys move quickly through
  // the list only the item the user stops on is opened (the preview shows what the list has meanwhile).
  const openTimer = useRef<number | undefined>(undefined)
  const openToken = useRef(0)

  const open = (item: FeedItem, delayMs = 0) => {
    const token = ++openToken.current

    window.clearTimeout(openTimer.current)
    setSelected(item)
    openTimer.current = window.setTimeout(() => {
      void openFeedItem(profile, item.id).then(
        full => token === openToken.current && setSelected(current => (current?.id === full.id ? full : current)),
        err => {
          if (token === openToken.current) {
            // Stop the "loading" note: what the list gave us is all there is.
            setSelected(current => (current?.id === item.id ? { ...current, content: current.content ?? '' } : current))
            notifyError(err, copy.openFailed)
          }
        }
      )
    }, delayMs)
  }

  useEffect(() => () => window.clearTimeout(openTimer.current), [])

  // An item picked on the search page (after the profile effect above, which clears the selection).
  const itemToOpen = useStore($feedItemToOpen)

  useEffect(() => {
    if (itemToOpen?.direction === profile) {
      open(itemToOpen.item)
      $feedItemToOpen.set(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemToOpen, profile])

  // ↑/↓ move through the list and the preview follows; Escape (in the preview) closes it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.defaultPrevented) {
        return
      }

      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isTypingTarget(event.target)) {
        return
      }

      if (visible.length === 0) {
        return
      }

      const at = selected ? visible.findIndex(item => item.id === selected.id) : -1
      const step = event.key === 'ArrowDown' ? 1 : -1

      const next =
        at === -1 ? (step === 1 ? 0 : visible.length - 1) : Math.min(visible.length - 1, Math.max(0, at + step))

      event.preventDefault()

      if (next !== at) {
        open(visible[next], KEY_OPEN_DELAY_MS)
      }
    }

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  })

  const at = selected ? visible.findIndex(item => item.id === selected.id) : -1

  // Keep the selected row in view as the arrows move it.
  const selectedId = selected?.id

  useEffect(() => {
    if (selectedId !== undefined) {
      document.querySelector(`[data-feed-item="${selectedId}"]`)?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [selectedId])

  const onScope = (value: string) => {
    setSelected(null)
    void setFeedScope(
      profile,
      value === 'all'
        ? { kind: 'all' }
        : value.startsWith('f:')
          ? { id: Number(value.slice(2)), kind: 'feed' }
          : { group: value.slice(2), kind: 'group' }
    )
  }

  return (
    <PageSearchShell
      {...props}
      onSearchChange={setQuery}
      searchHidden={state.feeds.length === 0}
      searchPlaceholder={copy.search}
      searchTrailingAction={
        <>
          <ToolbarButton
            icon="add"
            label={copy.add}
            onClick={() => setPanel(p => (p === 'add' ? null : 'add'))}
            pressed={panel === 'add'}
          />
          <ToolbarButton
            icon="list-flat"
            label={copy.manage}
            onClick={() => setPanel(p => (p === 'manage' ? null : 'manage'))}
            pressed={panel === 'manage'}
          />
          <ToolbarButton
            disabled={state.scanning || state.feeds.length === 0}
            icon="refresh"
            label={copy.fetchNow}
            onClick={fetchNow}
            spinning={state.scanning}
          />
        </>
      }
      searchValue={query}
      tabs={
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="text-sm font-semibold tracking-wide whitespace-nowrap text-(--ui-text-secondary) uppercase">
            {copy.title} · {profile}
          </h1>
          {state.feeds.length > 0 && (
            <>
              <SegmentedControl
                onChange={id => {
                  setFeedUnreadOnly(id === 'unread')
                  void loadFeeds(profile)
                }}
                options={[
                  { id: 'unread', label: scopeUnread ? `${copy.unread} · ${scopeUnread}` : copy.unread },
                  { id: 'all', label: copy.all }
                ]}
                value={unreadOnly ? 'unread' : 'all'}
              />
              {state.interests.active && (
                <SegmentedControl
                  onChange={id => {
                    setFeedSort(id)
                    void loadFeeds(profile)
                  }}
                  options={[
                    { id: 'newest', label: copy.sortNewest },
                    { id: 'relevance', label: copy.sortRelevance }
                  ]}
                  value={sort}
                />
              )}
              <select
                aria-label={copy.allFeeds}
                className="h-6 max-w-48 truncate rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-1.5 text-xs"
                onChange={event => onScope(event.target.value)}
                value={scopeValue}
              >
                <option value="all">{copy.allFeeds}</option>
                {groups.map(group => (
                  <optgroup key={group.name || '-'} label={group.name || copy.noGroup}>
                    {group.name && <option value={`g:${group.name}`}>{group.name}</option>}
                    {group.feeds.map(feed => (
                      <option key={feed.id} value={`f:${feed.id}`}>
                        {feedLabel(feed)}
                        {feed.unread ? ` (${feed.unread})` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {scopeUnread > 0 && (
                <Button
                  onClick={() => void markAllRead(profile).catch(err => notifyError(err, copy.loadFailed))}
                  size="xs"
                  variant="text"
                >
                  {copy.markAllRead}
                </Button>
              )}
            </>
          )}
        </div>
      }
    >
      <div
        className={cn(
          'grid h-full min-h-0',
          selected ? 'grid-cols-[minmax(15rem,22rem)_minmax(0,1fr)]' : 'grid-cols-1'
        )}
      >
        <div className="min-h-0 overflow-y-auto px-3 pb-6">
          {panel === 'add' && <AddFeedForm onDone={() => setPanel(null)} profile={profile} />}
          {panel === 'manage' && <ManageFeeds profile={profile} />}

          {state.error && (
            <p className="pt-3 text-sm text-destructive">
              {copy.loadFailed} {state.error}
            </p>
          )}

          {state.status === 'ready' && state.feeds.length === 0 && panel === null && (
            <div className="mx-auto flex max-w-md flex-col items-start gap-2 pt-10">
              <p className="text-sm text-(--ui-text-secondary)">{copy.empty}</p>
              <Button onClick={() => setPanel('add')} size="sm" variant="secondary">
                {copy.add}
              </Button>
            </div>
          )}

          {state.feeds.length > 0 && visible.length === 0 && state.status === 'ready' && (
            <p className="pt-6 text-sm text-(--ui-text-tertiary)">
              {query.trim() ? copy.noMatches : unreadOnly ? copy.nothingUnread : copy.noMatches}
            </p>
          )}

          <ul className="flex flex-col pt-1">
            {visible.map(item => (
              <li key={item.id}>
                <button
                  className={cn(
                    'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-(--chrome-action-hover)',
                    selected?.id === item.id && 'bg-(--chrome-action-hover)'
                  )}
                  data-feed-item={item.id}
                  onClick={() => open(item)}
                  type="button"
                >
                  <span
                    aria-hidden
                    className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', item.read ? 'bg-transparent' : 'bg-primary')}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-sm', item.read ? 'text-(--ui-text-secondary)' : 'font-medium')}>
                      {item.title}
                    </span>
                    <span className="block truncate text-xs text-(--ui-text-tertiary)">
                      {item.feed_title} · {dateFormat().format(new Date(item.published * 1000))}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {selected && (
          <ItemPreview
            item={selected}
            onClose={() => setSelected(null)}
            onNext={at >= 0 && at < visible.length - 1 ? () => open(visible[at + 1], KEY_OPEN_DELAY_MS) : undefined}
            onPrev={at > 0 ? () => open(visible[at - 1], KEY_OPEN_DELAY_MS) : undefined}
            profile={profile}
          />
        )}
      </div>
    </PageSearchShell>
  )
}

function ToolbarButton({
  disabled,
  icon,
  label,
  onClick,
  pressed,
  spinning
}: {
  disabled?: boolean
  icon: string
  label: string
  onClick: () => void
  pressed?: boolean
  spinning?: boolean
}) {
  return (
    <Button
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'hover:bg-transparent hover:text-foreground',
        pressed ? 'text-primary' : 'text-(--ui-text-tertiary)'
      )}
      disabled={disabled}
      onClick={onClick}
      size="icon-xs"
      title={label}
      type="button"
      variant="ghost"
    >
      <Codicon name={icon} size="0.875rem" spinning={spinning} />
    </Button>
  )
}

function AddFeedForm({ onDone, profile }: { onDone: () => void; profile: string }) {
  const copy = useI18n().t.feeds
  const [address, setAddress] = useState('')
  const [group, setGroup] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<null | string>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const submit = async () => {
    if (!address.trim() || busy) {
      return
    }

    setBusy(true)
    setError(null)

    try {
      const result = await addFeed(profile, address.trim(), group.trim())

      if (!result.created) {
        setError(copy.alreadyAdded)

        return
      }

      onDone()
    } catch (err) {
      setError(feedErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const importFile = async (file: File) => {
    try {
      const counts = await importOpml(profile, await file.text())

      notify({ durationMs: 4_000, kind: 'success', message: copy.importResult(counts.added, counts.skipped) })
      onDone()
      void scanFeeds(profile) // fetch the new feeds now: their current items become the baseline
    } catch (err) {
      notifyError(err, copy.importFailed)
    }
  }

  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-(--ui-stroke-tertiary) p-3"
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
    >
      <input
        aria-label={copy.addressPlaceholder}
        autoFocus
        className="h-8 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 text-sm"
        onChange={event => setAddress(event.target.value)}
        placeholder={copy.addressPlaceholder}
        value={address}
      />
      <input
        aria-label={copy.groupPlaceholder}
        className="h-8 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 text-sm"
        onChange={event => setGroup(event.target.value)}
        placeholder={copy.groupPlaceholder}
        value={group}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex items-center gap-2">
        <Button disabled={busy || !address.trim()} size="sm" type="submit" variant="secondary">
          {busy ? copy.adding : copy.addAction}
        </Button>
        <Button onClick={() => fileInput.current?.click()} size="xs" type="button" variant="text">
          {copy.importOpml}
        </Button>
        <input
          accept=".opml,.xml,text/xml,application/xml,text/x-opml"
          className="hidden"
          onChange={event => {
            const file = event.target.files?.[0]

            event.target.value = ''

            if (file) {
              void importFile(file)
            }
          }}
          ref={fileInput}
          type="file"
        />
      </div>
    </form>
  )
}

function ManageFeeds({ profile }: { profile: string }) {
  const copy = useI18n().t.feeds
  const state = useStore($feeds)
  const [removing, setRemoving] = useState<null | { id: number; title: string }>(null)

  const save = (id: number, patch: { group?: string; title?: string }) =>
    void editFeed(profile, id, patch).catch(err => notifyError(err, copy.loadFailed))

  const download = () =>
    void exportOpml(profile).then(
      opml => {
        const link = document.createElement('a')

        link.href = URL.createObjectURL(new Blob([opml], { type: 'text/x-opml' }))
        link.download = `hermes-feeds-${profile}.opml`
        link.click()
        URL.revokeObjectURL(link.href)
      },
      err => notifyError(err, copy.exportFailed)
    )

  return (
    <div className="flex flex-col gap-2 rounded-md border border-(--ui-stroke-tertiary) p-3">
      <InterestsEditor profile={profile} />
      {state.feeds.map(feed => (
        <div
          className="flex flex-col gap-1 border-b border-(--ui-stroke-tertiary) pb-2 last:border-b-0 last:pb-0"
          key={feed.id}
        >
          <div className="flex items-center gap-2">
            <input
              aria-label={copy.titleField}
              className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-sm hover:border-(--ui-stroke-tertiary) focus:border-(--ui-stroke-tertiary)"
              defaultValue={feed.title}
              key={`t${feed.id}${feed.title}`}
              onBlur={event => event.target.value.trim() !== feed.title && save(feed.id, { title: event.target.value })}
              placeholder={feed.url}
            />
            <input
              aria-label={copy.groupField}
              className="h-7 w-28 shrink-0 rounded-md border border-transparent bg-transparent px-1.5 text-xs hover:border-(--ui-stroke-tertiary) focus:border-(--ui-stroke-tertiary)"
              defaultValue={feed.group_name}
              key={`g${feed.id}${feed.group_name}`}
              onBlur={event =>
                event.target.value.trim() !== feed.group_name && save(feed.id, { group: event.target.value })
              }
              placeholder={copy.noGroup}
            />
            <Button
              aria-label={copy.remove}
              onClick={() => setRemoving({ id: feed.id, title: feedLabel(feed) })}
              size="icon-xs"
              title={copy.remove}
              variant="ghost"
            >
              <Codicon name="trash" size="0.875rem" />
            </Button>
          </div>
          <p className="truncate px-1.5 text-[0.6875rem] text-(--ui-text-tertiary)" title={feed.url}>
            {feed.url} ·{' '}
            {feed.last_checked
              ? `${copy.checked} ${new Date(feed.last_checked * 1000).toLocaleString(formatLocale())}`
              : copy.neverChecked}
          </p>
          {feed.error && <p className="px-1.5 text-[0.6875rem] text-destructive">{feed.error}</p>}
        </div>
      ))}
      <div>
        <Button onClick={download} size="xs" variant="text">
          {copy.exportOpml}
        </Button>
      </div>
      <ConfirmDialog
        confirmLabel={copy.remove}
        description={removing ? copy.removeConfirm(removing.title) : null}
        destructive
        onClose={() => setRemoving(null)}
        onConfirm={() => (removing ? removeFeed(profile, removing.id) : undefined)}
        open={removing !== null}
        title={copy.remove}
      />
    </div>
  )
}

function InterestsEditor({ profile }: { profile: string }) {
  const copy = useI18n().t.feeds
  const { interests } = useStore($feeds)
  const [text, setText] = useState(interests.text)
  const [busy, setBusy] = useState(false)

  // Follow the saved text when it changes underneath (another profile, a reload).
  useEffect(() => setText(interests.text), [interests.text])

  const save = () => {
    setBusy(true)
    void saveInterests(profile, text)
      .then(() => notify({ durationMs: 2_500, kind: 'success', message: copy.interestsSaved }))
      .catch(err => notifyError(err, copy.interestsFailed))
      .finally(() => setBusy(false))
  }

  return (
    <div className="flex flex-col gap-1.5 border-b border-(--ui-stroke-tertiary) pb-3">
      <h3 className="text-xs font-semibold tracking-wide text-(--ui-text-secondary) uppercase">
        {copy.interestsTitle}
      </h3>
      <p className="text-[0.6875rem] text-(--ui-text-tertiary)">{copy.interestsHint}</p>
      <textarea
        aria-label={copy.interestsTitle}
        className="min-h-20 rounded-md border border-(--ui-stroke-tertiary) bg-transparent px-2 py-1.5 text-sm"
        onChange={event => setText(event.target.value)}
        placeholder={copy.interestsPlaceholder}
        value={text}
      />
      {text.trim() && !interests.model_installed && (
        <p className="text-[0.6875rem] text-(--ui-text-tertiary)">{copy.interestsNeedModel}</p>
      )}
      <div>
        <Button disabled={busy || text === interests.text} onClick={save} size="xs" variant="secondary">
          {copy.interestsSave}
        </Button>
      </div>
    </div>
  )
}

interface ItemPreviewProps {
  item: FeedItem
  onClose: () => void
  onNext?: () => void
  onPrev?: () => void
  profile: string
}

function ItemPreview({ item, onClose, onNext, onPrev, profile }: ItemPreviewProps) {
  const [reading, setReading] = useState(false)
  const readerCopy = useI18n().t.reader
  const copy = useI18n().t.feeds
  const notesCopy = useI18n().t.directionNotes
  const cardCopy = useI18n().t.direction
  const body = (item.content || item.summary || '').trim()
  const stopReading = useCallback(() => setReading(false), [])

  const about = [item.feed_title, item.author, new Date(item.published * 1000).toLocaleDateString(formatLocale())]
    .filter(Boolean)
    .join(' · ')

  useEffect(() => offerToRead(() => setReading(true)), [])

  const navigate = useNavigate()
  const { pathname } = useLocation()

  useEffect(() => {
    // An open dialog above takes Escape for itself (and marks it handled).
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !event.defaultPrevented && onClose()

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = () =>
    void saveAnswerToNotes(profile, itemMarkdown(item), notesCopy.chooseTitle, quotedFrom(item.feed_title)).then(
      saved =>
        saved &&
        notify({
          action: { label: copy.revealNote, onClick: () => void window.hermesDesktop.notes.reveal(saved.path) },
          durationMs: 6_000,
          kind: 'success',
          message: saved.name,
          title: copy.savedToNotes
        }),
      err => notifyError(err, copy.saveFailed)
    )

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-l border-(--ui-stroke-tertiary)">
      <header className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        {item.url && (
          <Button onClick={() => void window.hermesDesktop.openExternal(item.url)} size="xs" variant="secondary">
            {copy.openLink}
          </Button>
        )}
        <Button
          onClick={() => askAboutFeedItem(item, profile, copy.askPrompt, { navigate, pathname })}
          size="xs"
          variant="ghost"
        >
          {copy.askAgent}
        </Button>
        <Button onClick={() => setReading(true)} size="xs" variant="ghost">
          {readerCopy.read}
        </Button>
        <Button onClick={save} size="xs" variant="ghost">
          {copy.saveToNotes}
        </Button>
        <Button onClick={() => beginNewCard(profile, feedCardDraft(item))} size="xs" variant="ghost">
          {cardCopy.makeCard}
        </Button>
        <CopyButton appearance="icon" buttonSize="icon-xs" label={copy.copyText} text={itemMarkdown(item)} />
        <Button
          aria-label={copy.closePreview}
          className="ml-auto"
          onClick={onClose}
          size="icon-xs"
          title={copy.closePreview}
          variant="ghost"
        >
          <Codicon name="close" size="0.875rem" />
        </Button>
      </header>
      {reading && (
        <Reader id={String(item.id)} onClose={stopReading} onNext={onNext} onPrev={onPrev} title={item.title}>
          <h1>{item.title}</h1>
          <p className="reader-note">{about}</p>
          <CompactMarkdown text={body} />
          {!body && item.content !== undefined && <p className="reader-note">{copy.noText}</p>}
          {item.content === undefined && <p className="reader-note">{copy.loadingText}</p>}
        </Reader>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        <h2 className="pt-1 text-base font-semibold">{item.title}</h2>
        <p className="pt-0.5 pb-3 text-[0.6875rem] text-(--ui-text-tertiary)">{about}</p>
        {body ? (
          <CompactMarkdown className="text-sm text-foreground" text={body} />
        ) : (
          item.content !== undefined && <p className="text-sm text-(--ui-text-tertiary)">{copy.noText}</p>
        )}
        {item.content === undefined && <p className="pt-3 text-xs text-(--ui-text-tertiary)">{copy.loadingText}</p>}
      </div>
    </aside>
  )
}
