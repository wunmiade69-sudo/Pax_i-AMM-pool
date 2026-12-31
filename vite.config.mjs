import { defineConfig, loadEnv } from 'vite'
import { createRuntime } from './server/runtime.mjs'

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: 'goke-rewards-api',
    configureServer(server) {
      const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
      const runtime = createRuntime(env)
      server.middlewares.use(runtime.api)
      server.httpServer?.once('close', () => runtime.rewards.close())
    }
  }],
  build: {
    rollupOptions: {
      input: ['index.html', 'liquidity.html', 'task.html', 'admin.html', 'lock.html', 'terms.html', 'privacy.html', 'whitepaper.html']
    }
  }
}))
