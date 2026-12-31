import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { createRuntime } from './runtime.mjs'

try { process.loadEnvFile('.env.local') } catch (error) { if (error.code !== 'ENOENT') throw error }
const root = resolve('dist')
const runtime = createRuntime(process.env)
const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '127.0.0.1'
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon' }
const security = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' https://bsc-rpc.publicnode.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
}

const server = createServer(async (req, res) => {
  if (req.url?.startsWith('/api/')) return runtime.api(req, res)
  for (const [name, value] of Object.entries(security)) res.setHeader(name, value)
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed')
  if (!existsSync(root)) return res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Run npm run build first.')
  let pathname
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname) } catch { return res.writeHead(400).end('Bad request') }
  if (pathname.includes('\0')) return res.writeHead(400).end('Bad request')
  const target = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
  if (!target.startsWith(root + sep) || !existsSync(target) || !statSync(target).isFile()) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
  const headers = { 'Content-Type': mime[extname(target)] || 'application/octet-stream', 'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' }
  res.writeHead(200, headers)
  res.end(req.method === 'HEAD' ? undefined : readFileSync(target))
})

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Choose another PORT.` : error.message)
  runtime.rewards.close()
  process.exitCode = 1
})
server.listen(port, host, () => {
  console.log(`Goke Token: http://${host}:${port}`)
  const methods = [...(runtime.admin.supabase ? ['supabase'] : []), ...(runtime.admin.password ? ['password'] : [])]
  console.log(`Task admin: ${methods.length ? `enabled (${methods.join(', ')})` : 'disabled (configure Supabase admin auth or set ADMIN_PASSWORD)'}`)
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { runtime.rewards.close(); process.exit(0) }))
