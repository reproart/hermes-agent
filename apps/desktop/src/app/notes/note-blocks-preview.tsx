import { memo, useMemo } from 'react'

import { CompactMarkdown } from '@/components/chat/compact-markdown'
import { authorNames } from '@/lib/note-authors'
import { splitNoteBlocks } from '@/lib/note-blocks'
import { cn } from '@/lib/utils'

interface BlockProps {
  by: string
  lines: number
  start: number
  text: string
}

const Block = memo(function Block({ by, lines, start, text }: BlockProps) {
  return (
    <div
      className={cn('mb-2 last:mb-0', by && 'border-l-2 border-primary/40 pl-2.5')}
      data-line={start}
      data-lines={lines}
      title={by || undefined}
    >
      <CompactMarkdown className="text-sm text-foreground" text={text} />
    </div>
  )
})

/**
 * The preview of a note as top-level blocks, each wrapped with the source line it starts on
 * (`data-line`). The scroll sync reads those wrappers to align the preview with the editor by text
 * rather than by proportion. Must sit in a positioned scroll container (offsetTop is measured
 * against it). `authors` names the others who wrote in each line; their blocks get a mark and their name on hover.
 */
export function NoteBlocksPreview({ authors = [], text }: { authors?: string[][]; text: string }) {
  const blocks = useMemo(() => splitNoteBlocks(text), [text])

  return (
    <>
      {blocks.map(block => (
        <Block
          by={authorNames(authors.slice(block.start, block.start + block.lines).flat())}
          key={`${block.start}:${block.text.length}`}
          lines={block.lines}
          start={block.start}
          text={block.text}
        />
      ))}
    </>
  )
}
