import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// BASE_PATH lets the GitHub Pages workflow serve from /<repo-name>/.
// Locally and on most other hosts it's just "/".
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  build: {
    // MapLibre alone is ~1 MB minified; it gets its own long-cached chunk.
    chunkSizeWarningLimit: 1100,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'maplibre', test: /node_modules[\\/]maplibre-gl/ }],
        },
      },
    },
  },
  test: { include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'] },
})
