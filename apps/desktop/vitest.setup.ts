import { cleanup } from '@testing-library/react'
import { afterAll, afterEach } from 'vitest'

// A test file may leave fake timers on, so keep the real one.
const realSetTimeout = globalThis.setTimeout

// Vitest globals are off, so Testing Library does not unmount by itself.
afterEach(cleanup)

// React and the scroll library leave work on the macrotask queue (including
// frames that request another frame). Let it run while `window` still exists:
// on a slow machine it otherwise fires after jsdom is gone and fails the run.
afterAll(async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise(resolve => realSetTimeout(resolve, 0))
  }
})
