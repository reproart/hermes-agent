import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { parseManual, searchManual, withLabelsOf } from '@/lib/manual'
import { cn } from '@/lib/utils'
import { startSetup } from '@/store/setup'

import manual from '../../../../../docs/manual.ru.md?raw'
import { NoteBlocksPreview } from '../notes/note-blocks-preview'

import { SettingsContent } from './primitives'

/** The user's manual, docs/manual.ru.md, one section at a time or what the search finds. */
export function HelpSettings() {
  const { locale, t } = useI18n()
  const copy = t.settings.help
  const sections = useMemo(() => parseManual(withLabelsOf(manual, locale)), [locale])
  const [current, setCurrent] = useState(0)
  const [query, setQuery] = useState('')
  const searching = Boolean(query.trim())
  const shown = searching ? searchManual(sections, query) : sections.slice(current, current + 1)

  return (
    <SettingsContent>
      <div className="grid gap-4 pb-10">
        <Input
          aria-label={copy.search}
          onChange={event => setQuery(event.target.value)}
          placeholder={copy.search}
          type="search"
          value={query}
        />
        <nav aria-label={copy.sections} className="flex flex-wrap gap-1.5">
          {sections.map((section, index) => (
            <Button
              aria-current={!searching && index === current}
              className={cn('h-auto py-1 text-xs', !searching && index === current && 'bg-(--ui-control-active-background)')}
              key={section.title}
              onClick={() => {
                setCurrent(index)
                setQuery('')
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              {section.title.replace(/^\d+\. /, '')}
            </Button>
          ))}
        </nav>
        <div>
          <Button onClick={startSetup} size="sm" type="button" variant="textStrong">
            {copy.setup}
          </Button>
        </div>
        {copy.language && <p className="text-xs text-muted-foreground">{copy.language}</p>}
        {searching && !shown.length && <p className="text-sm text-muted-foreground">{copy.nothing}</p>}
        {shown.map(section => (
          <section key={section.title}>
            <h2 className="mb-2 text-base font-semibold tracking-tight">{section.title}</h2>
            <NoteBlocksPreview text={section.blocks.map(block => block.text).join('\n\n')} />
          </section>
        ))}
      </div>
    </SettingsContent>
  )
}
