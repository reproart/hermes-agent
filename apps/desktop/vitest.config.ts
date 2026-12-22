import { defineConfig, mergeConfig } from 'vitest/config'

import viteConfig from './vite.config'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      dir: 'src',
      environment: 'jsdom',
      setupFiles: ['./vitest.setup.ts']
    }
  })
)
