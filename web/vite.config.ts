import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// `npm run dev` serves the UI on the origin that the example Kratos allows and
// forwards the backend's routes to a portal binary on another port.
const backend = process.env.PORTAL_BACKEND ?? 'http://localhost:8081'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    // The production CSP has no `data:` for scripts, styles or fonts.
    assetsInlineLimit: 0,
    emptyOutDir: true,
  },
  server: {
    port: 8080,
    strictPort: true,
    proxy: { '/api': backend, '/hydra': backend },
  },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://localhost:8080/' } },
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 20_000,
    restoreMocks: true,
    unstubGlobals: true,
    globals: true,
  },
})
