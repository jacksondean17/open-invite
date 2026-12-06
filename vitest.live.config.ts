import { defineConfig } from 'vitest/config'

// Talks to the real public relays. Run with `npm run test:live`.
export default defineConfig({
  test: { environment: 'node', include: ['live/**/*.test.ts'], testTimeout: 60000 },
})
