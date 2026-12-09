import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: 'immutable-build-mode',
    generateBundle() {
      this.emitFile({type:'asset',fileName:'build-mode.json',source:JSON.stringify({mode:process.env.VITE_APP_MODE || 'release-candidate',version:'1.14.1'})})
    },
  }],
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
