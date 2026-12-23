import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import { NoteBlocksPreview } from './note-blocks-preview'

afterEach(cleanup)

it('marks the paragraphs others wrote in, with their names', () => {
  render(<NoteBlocksPreview authors={[[], [], ['&qwen\\:7b', '@Anna'], []]} text={'Mine\n\nTogether\n'} />)

  expect(screen.getByText('Together').closest('[data-line]')?.getAttribute('title')).toBe('qwen:7b, Anna')
  expect(screen.getByText('Mine').closest('[data-line]')?.hasAttribute('title')).toBe(false)
})
