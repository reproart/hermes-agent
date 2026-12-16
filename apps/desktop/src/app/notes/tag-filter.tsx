import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

interface NotesTagFilterProps {
  /** Tags of the notes with how many notes carry each (most used first). */
  counts: Array<{ count: number; tag: string }>
  onClear: () => void
  onToggle: (tag: string) => void
  selected: string[]
}

/**
 * The tag icon next to the search: a menu of the #tags found in the notes, any number can be
 * ticked (a note must carry all of them). The badge on the icon shows how many are ticked, so a
 * filter is never forgotten. The menu stays open while ticking, for picking several.
 */
export function NotesTagFilter({ counts, onClear, onToggle, selected }: NotesTagFilterProps) {
  const copy = useI18n().t.directionNotes

  if (counts.length === 0 && selected.length === 0) {
    return null
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={copy.filterByTag}
          className={cn(
            'relative hover:bg-transparent hover:text-foreground',
            selected.length ? 'text-primary' : 'text-(--ui-text-tertiary)'
          )}
          size="icon-xs"
          title={copy.filterByTag}
          type="button"
          variant="ghost"
        >
          <Codicon name="tag" size="0.875rem" />
          {selected.length > 0 && (
            <span className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full bg-primary text-[0.5625rem] leading-none font-medium text-primary-foreground">
              {selected.length}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 min-w-44">
        {counts.map(({ count, tag }) => {
          const on = selected.includes(tag)

          return (
            <DropdownMenuItem
              aria-checked={on}
              key={tag}
              onSelect={event => {
                event.preventDefault() // keep the menu open: several tags can be ticked in one go
                onToggle(tag)
              }}
              role="menuitemcheckbox"
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                {on && <Codicon name="check" size="0.75rem" />}
              </span>
              <span className="min-w-0 flex-1 truncate">#{tag}</span>
              <span className="text-(--ui-text-tertiary) tabular-nums">{count}</span>
            </DropdownMenuItem>
          )
        })}
        {selected.length > 0 && (
          <>
            {counts.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={onClear}>{copy.clearFilter}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
