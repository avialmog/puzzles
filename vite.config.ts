import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // GitHub Pages serves this repo under /puzzles/, so a production build has to
  // reference its assets from there. It also feeds import.meta.env.BASE_URL, which is
  // how shared/scan/ocr.ts finds the Tesseract models. The dev server stays at root.
  base: command === 'build' ? '/puzzles/' : '/',
  plugins: [react()],
  test: {
    environment: 'node',
    globals: true,
    setupFiles: './src/setupTests.ts',
    pool: 'threads',
  },
}))
