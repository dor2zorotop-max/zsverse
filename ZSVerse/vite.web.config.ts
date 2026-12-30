import { fileURLToPath, URL } from 'node:url'
import { Agent } from 'node:https'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const project = fileURLToPath(new URL('.', import.meta.url))
const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const backendPort = Number(process.env.ZHISHUVERSE_WEB_BACKEND_PORT || 8890)
const controlled = process.env.ZSVERSE_CONTROLLED_WEB_PREVIEW === '1'
const controlledDomain = 'zhishuverse.cn'
if (!Number.isInteger(backendPort) || backendPort < 1024 || backendPort > 65535) {
  throw new Error('ZHISHUVERSE_WEB_BACKEND_PORT must be an integer between 1024 and 65535')
}

function localCandidateDownload(): Plugin {
  const { version } = JSON.parse(readFileSync(fromHere('package.json'), 'utf8'))
  const filename = `ZSVerse-${version}-x64-setup.exe`
  const directory = `../artifacts/zhishuverse-windows-${version}/`
  const downloadPath = `/releases/${filename}`
  return {
    name: 'zsverse-local-candidate-download',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return next()
        if (request.url !== '/releases/windows.json' && request.url !== downloadPath) return next()
        const setup = fromHere(directory + filename)
        let release
        try {
          const build = JSON.parse(readFileSync(fromHere(directory + 'windows-build.json'), 'utf8'))
          const file = build.files.find((entry: {name: string}) => entry.name === filename)
          const stat = statSync(setup)
          if (build.version !== version || build.candidate !== true || file?.sizeBytes !== stat.size || !/^[a-f\d]{64}$/i.test(file.sha256)) return next()
          release = {version, downloadPath, releasedAt:stat.mtime.toISOString(), sha256:file.sha256, sizeBytes:stat.size, candidate:true}
        } catch {
          return next()
        }
        response.setHeader('Cache-Control', 'no-store')
        if (request.url === '/releases/windows.json') {
          response.setHeader('Content-Type', 'application/json')
          return response.end(request.method === 'HEAD' ? undefined : JSON.stringify(release))
        }
        response.setHeader('Content-Type', 'application/octet-stream')
        response.setHeader('Content-Length', release.sizeBytes)
        response.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
        if (request.method === 'HEAD') return response.end()
        const stream = createReadStream(setup)
        response.on('close', () => stream.destroy())
        stream.on('error', () => response.destroy())
        stream.pipe(response)
      })
    },
  }
}

export default defineConfig({
  root: fromHere('./web'),
  publicDir: fromHere('./public'),
  plugins: [react(), ...(controlled ? [localCandidateDownload()] : [])],
  server: {
    host: '127.0.0.1',
    port: 5184,
    strictPort: true,
    fs: { allow: [project] },
    proxy: {
      '/v1': {
        target: controlled ? 'https://127.0.0.1:18445' : `http://127.0.0.1:${backendPort}`,
        changeOrigin: controlled,
        ...(controlled ? {
          agent: new Agent({ servername: controlledDomain }),
          headers: { host: controlledDomain },
        } : {}),
        // Origin handling is scoped to the loopback development server.
        configure(proxy) {
          proxy.on('proxyReq', (request, incoming) => {
            const origin = incoming.headers.origin
            if (origin === `http://${incoming.headers.host}`) {
              if (controlled) request.setHeader('origin', `https://${controlledDomain}`)
              else request.removeHeader('origin')
            }
            if (controlled) request.setHeader('host', controlledDomain)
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
