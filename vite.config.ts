import preact from '@preact/preset-vite'
import { defineConfig } from 'vitest/config'
import { viteSingleFile } from 'vite-plugin-singlefile'

// The whole app builds to one self-contained dist/index.html: no server code,
// no external requests except to relays. Host it anywhere static files are served.
export default defineConfig({
  base: './',
  plugins: [preact(), viteSingleFile()],
  build: { target: 'es2022' },
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
})
