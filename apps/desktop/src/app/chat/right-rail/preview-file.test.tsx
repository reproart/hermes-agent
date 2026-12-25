import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { $readerPage } from '@/store/reader'

import { LocalFilePreview } from './preview-file'

afterEach(() => {
  cleanup()
  $readerPage.set(null)
})

it('opens a Markdown file in the reader, without its YAML header', async () => {
  const text = '---\ntags: [a]\n---\n# Plan\n\nText'

  Object.assign(window, {
    hermesDesktop: { readFileText: vi.fn(async () => ({ language: 'markdown', path: '/x/plan.md', text })) }
  })
  render(
    <LocalFilePreview
      reloadKey={0}
      target={{
        kind: 'file',
        label: 'plan.md',
        path: '/x/plan.md',
        previewKind: 'text',
        source: '/x/plan.md',
        url: 'file:///x/plan.md'
      }}
    />
  )

  fireEvent.click(await screen.findByRole('button', { name: 'Open in the reader' }))
  expect($readerPage.get()).toEqual({ text: '# Plan\n\nText', title: 'plan.md' })
})
