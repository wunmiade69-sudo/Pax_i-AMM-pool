// Keep SQLite on the persistent Node host. Forward only the app's API routes.
const routes = new Set(['tasks','nonce','session','me','buyer/verify','checkin','task',
  'admin/config','admin/session','admin/overview','admin/campaigns','admin/points','admin/rate','admin/review','admin/freeze','admin/export.csv'])

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const fail = (status,error) => res.status(status).json({error})
  const route = req.query.route
  if (!routes.has(route)) return fail(404,'That request is not available.')
  if (!['GET','POST','PATCH'].includes(req.method)) return fail(405,'That request method is not supported.')
  if (!process.env.REWARDS_ORIGIN) return fail(503,'The rewards service is not available right now.')
  try {
    const target = new URL(process.env.REWARDS_ORIGIN)
    if (target.protocol !== 'https:' || target.host === req.headers.host) return fail(503,'The rewards service is not available right now.')
    const headers = {}
    for (const name of ['authorization','origin','content-type']) {
      if (req.headers[name]) headers[name] = req.headers[name]
    }
    const ip = req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for']
    if (ip) headers['x-forwarded-for'] = ip.split(',')[0].trim()
    const body = req.method === 'GET' ? undefined : JSON.stringify(req.body)
    const response = await fetch(`${target.origin}/api/${route}`, {
      method:req.method, headers, body, redirect:'error', signal:AbortSignal.timeout(20000)
    })
    for (const name of ['content-type','content-disposition','retry-after']) {
      if (response.headers.has(name)) res.setHeader(name,response.headers.get(name))
    }
    res.status(response.status).end(Buffer.from(await response.arrayBuffer()))
  } catch {
    return fail(502,'The rewards service is temporarily unavailable. Please try again.')
  }
}
