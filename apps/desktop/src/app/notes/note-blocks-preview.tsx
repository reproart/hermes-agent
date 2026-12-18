import { memo, useMemo } from 'react'

import { CompactMarkdown } from '@/components/chat/compact-markdown'
import { splitNoteBlocks } from '@/lib/note-blocks'

const Block = memo(function Block({ lines, start, text }: { lines: number; start: number; text: string }) {
  return (
    <div className="mb-2 last:mb-0" data-line={start} data-lines={lines}>
      <CompactMarkdown className="text-sm text-foreground" text={text} />
    </div>
  )
})

/**
 * The preview of a note as top-level blocks, each wrapped with the source line it starts on
 * (`data-line`). The scroll sync reads those wrappers to align the preview with the editor by text
 * rather than by proportion. Must sit in a positioned scroll container (offsetTop is measured
 * against it).
 */
export function NoteBlocksPreview({ text }: { text: string }) {
  const blocks = useMemo(() => splitNoteBlocks(text), [text])

  return (
    <>
      {blocks.map(block => (
        <Block key={`${block.start}:${block.text.length}`} lines={block.lines} start={block.start} text={block.text} />
      ))}
    </>
  )
}
