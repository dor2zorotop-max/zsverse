import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const backendPort = Number(process.env.ZHISHUVERSE_WEB_BACKEND_PORT || 8890)
if (!Number.isInteger(backendPort) || backendPort < 1024 || backendPort > 65535) {
  throw new Error('ZHISHUVERSE_WEB_BACKEND_PORT must be an integer between 1024 and 65535')
}

export default defineConfig({
  root: fromHere('./web'),
  publicDir: fromHere('./public'),
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5184,
    strictPort: true,
    fs: { allow: [fromHere('.')] },
    proxy: {
      '/v1': {
        target: `http://127.0.0.1:${backendPort}`,
        configure(proxy) {
          proxy.on('proxyReq', (request, incoming) => {
            if (incoming.headers.origin === `http://${incoming.headers.host}`) request.removeHeader('origin')
          })
        },
      },
    },
  },
  build: {
    outDir: fromHere('./dist-web'),
    emptyOutDir: true,
    rollupOptions: {
      input: [
        fromHere('./web/index.html'),
        fromHere('./web/app/index.html'),
        fromHere('./web/download/index.html'),
        fromHere('./web/plan/index.html'),
        fromHere('./web/docs/index.html'),
      ],
    },
  },
})
