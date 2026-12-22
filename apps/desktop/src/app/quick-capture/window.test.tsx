import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { $activeGatewayProfile } from '@/store/profile'
import { $captureText } from '@/store/quick-capture'

vi.mock('@/themes/context', () => ({
  readBootProfileKey: () => 'work',
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children
}))

afterEach(cleanup)

it('follows the main window each time it is shown, and only in its own window', async () => {
  let show = () => {}

  window.hermesDesktop = {
    api: vi.fn().mockRejectedValue(new Error('offline')),
    quickCapture: {
      onShown: (callback: () => void) => {
        show = callback

        return () => undefined
      }
    }
  } as never
  $activeGatewayProfile.set('default')

  // main.tsx imports this in every window, the main one included.
  const { QuickCaptureWindow } = await import('./window')

  expect($activeGatewayProfile.get()).toBe('default')

  render(<QuickCaptureWindow />)
  expect($activeGatewayProfile.get()).toBe('work')

  act(() => $captureText.set('черновик'))
  $activeGatewayProfile.set('default')
  act(() => show())
  expect($activeGatewayProfile.get()).toBe('work')
  expect(((await screen.findByRole('textbox')) as HTMLTextAreaElement).value).toBe('черновик')
})
