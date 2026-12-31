import test from 'node:test'
import assert from 'node:assert/strict'
import handler from '../api/rewards.mjs'

test('Vercel forwards authenticated JSON and preserves API status without caching',async t=>{
  const req={method:'PATCH',query:{route:'admin/rate'},headers:{authorization:'Bearer test',origin:'https://site.example','content-type':'application/json'},body:{rate:'2'}}
  const res={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(value){this.body=value},end(bytes){this.body=JSON.parse(bytes)}}
  const previous=process.env.REWARDS_ORIGIN
  t.after(()=>{if(previous===undefined)delete process.env.REWARDS_ORIGIN;else process.env.REWARDS_ORIGIN=previous})
  delete process.env.REWARDS_ORIGIN
  await handler(req,res)
  assert.equal(res.code,503)
  process.env.REWARDS_ORIGIN='https://backend.example'
  const upstream=t.mock.method(globalThis,'fetch',async()=>Response.json({error:'Expired'},{status:401}))
  await handler(req,res)
  const [url,options]=upstream.mock.calls[0].arguments
  assert.equal(url,'https://backend.example/api/admin/rate')
  assert.equal(options.method,'PATCH')
  assert.equal(options.headers.authorization,req.headers.authorization)
  assert.equal(options.headers.origin,req.headers.origin)
  assert.deepEqual(JSON.parse(options.body),req.body)
  assert.equal(res.code,401)
  assert.equal(res.body.error,'Expired')
  assert.match(res.headers['Cache-Control'],/no-store/)

  const configReq={method:'GET',query:{route:'admin/config'},headers:{}}
  const configRes={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(value){this.body=value},end(bytes){this.body=JSON.parse(bytes)}}
  upstream.mock.mockImplementation(async()=>Response.json({methods:['supabase']}))
  await handler(configReq,configRes)
  assert.equal(configRes.code,200)
  assert.deepEqual(configRes.body.methods,['supabase'])
  assert.equal(upstream.mock.calls.at(-1).arguments[0],'https://backend.example/api/admin/config')

  const pointsReq={method:'PATCH',query:{route:'admin/points'},headers:{authorization:'Bearer test','content-type':'application/json'},body:{checkin:'20',streak:'200',social:'75'}}
  const pointsRes={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(value){this.body=value},end(bytes){this.body=JSON.parse(bytes)}}
  upstream.mock.mockImplementation(async()=>Response.json({points:{checkin:20,streak:200,social:75}}))
  await handler(pointsReq,pointsRes)
  assert.equal(pointsRes.code,200)
  assert.deepEqual(pointsRes.body.points,{checkin:20,streak:200,social:75})
  assert.equal(upstream.mock.calls.at(-1).arguments[0],'https://backend.example/api/admin/points')
})
