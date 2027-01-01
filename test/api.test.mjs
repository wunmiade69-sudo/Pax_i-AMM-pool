import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {Wallet} from 'ethers'
import {Rewards,HttpError} from '../server/rewards.mjs'
import {createApi} from '../server/http.mjs'

test('HTTP API enforces sessions, origin checks, admin auth and desired conversion',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'goke-http-'))
  const rewards=new Rewards({dir,secret:'k'.repeat(40),ipSecret:'p'.repeat(40)})
  const proof='0x'+'ab'.repeat(32)
  const api=createApi({rewards,siteOrigin:'https://preview.example',adminPassword:'private-admin-pass',verifyBuyer:async(wallet,hash)=>{
    if(hash!==proof)throw new HttpError(400,'No purchase found.')
    return {txHash:hash,block:42}
  }})
  const server=createServer((req,res)=>api(req,res))
  server.listen(0,'127.0.0.1');await once(server,'listening')
  t.after(()=>{server.close();rewards.close();rmSync(dir,{recursive:true,force:true})})
  const url=`http://127.0.0.1:${server.address().port}`
  const post=(route,data,headers={})=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)})
  const patch=(route,data,headers={})=>fetch(url+route,{method:'PATCH',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)})
  const wallet=new Wallet('0x'+'33'.repeat(32))
  const request=await post('/api/nonce',{wallet:wallet.address},{Origin:'https://preview.example'})
  assert.equal(request.status,200)
  const nonce=await request.json()
  const session=await (await post('/api/session',{wallet:wallet.address,signature:wallet.signMessageSync(nonce.message)})).json()
  const auth={Authorization:'Bearer '+session.token}
  assert.equal((await post('/api/checkin',{},auth)).status,403)
  assert.equal((await post('/api/buyer/verify',{hash:'bad'},auth)).status,400)
  assert.equal((await post('/api/buyer/verify',{hash:proof},auth)).status,200)
  assert.equal((await post('/api/checkin',{},auth)).status,200)
  assert.equal((await post('/api/checkin',{},auth)).status,409)
  assert.equal((await post('/api/checkin',{},{...auth,Origin:'https://attacker.example'})).status,403)
  const me=await (await fetch(url+'/api/me',{headers:auth})).json()
  assert.equal(me.points,10)
  assert.match(await fetch(url+'/api/tasks').then(r=>r.text()),/x-comment/)
  assert.equal((await post('/api/admin/session',{password:'wrong-password'})).status,401)
  const admin={Authorization:'Bearer '+(await (await post('/api/admin/session',{password:'private-admin-pass'})).json()).token}
  assert.equal((await patch('/api/admin/rate',{rate:'bad'},admin)).status,400)
  assert.equal((await patch('/api/admin/rate',{rate:'4.5'},admin)).status,200)
  assert.equal((await patch('/api/admin/points',{checkin:'0',streak:'100',social:'50'},admin)).status,400)
  assert.equal((await patch('/api/admin/points',{checkin:'20.5',streak:'100',social:'50'},admin)).status,400)
  const savedPoints=await patch('/api/admin/points',{checkin:'20',streak:'200',social:'75'},admin)
  assert.equal(savedPoints.status,200)
  assert.deepEqual((await savedPoints.json()).points,{checkin:20,social:75,streak:200})
  const taskData=await (await fetch(url+'/api/tasks')).json()
  assert.deepEqual(taskData.points,{checkin:20,social:75,streak:200})
  assert.equal(taskData.catalog[0].reward,75)
  assert.equal((await fetch(url+'/api/me',{headers:auth}).then(r=>r.json())).gokeWei,'45000000000000000')
  const csv=await fetch(url+'/api/admin/export.csv',{headers:admin})
  assert.match(csv.headers.get('content-type'),/text\/csv/)
  assert.match(await csv.text(),new RegExp(wallet.address.toLowerCase()))
  assert.equal((await fetch(url+'/api/admin/export.csv',{headers:{Authorization:'Bearer invalid'}})).status,401)
})

test('Supabase admin role gates every admin route without a local admin password',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'goke-supabase-http-'))
  const rewards=new Rewards({dir,secret:'k'.repeat(40),ipSecret:'p'.repeat(40)})
  const supabaseAdmin={
    async signIn(email,password){
      if(email!=='admin@example.com'||password!=='secret-password')throw new HttpError(401,'Incorrect admin email or password.')
      return {token:'supabase-admin-token',method:'supabase'}
    },
    async verify(token){
      if(token==='supabase-admin-token')return {ok:true,userId:'user-1'}
      if(token==='supabase-nonadmin-token')return {ok:false,reason:'forbidden'}
      return {ok:false,reason:'invalid'}
    }
  }
  const api=createApi({rewards,supabaseAdmin})
  const server=createServer((req,res)=>api(req,res))
  server.listen(0,'127.0.0.1');await once(server,'listening')
  t.after(()=>{server.close();rewards.close();rmSync(dir,{recursive:true,force:true})})
  const url=`http://127.0.0.1:${server.address().port}`
  const post=(route,data,headers={})=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)})

  const config=await (await fetch(url+'/api/admin/config')).json()
  assert.deepEqual(config.methods,['supabase'])
  assert.equal((await post('/api/admin/session',{password:'private-admin-pass'})).status,400)
  const rejected=await post('/api/admin/session',{email:'admin@example.com',password:'wrong-password'})
  assert.equal(rejected.status,401)
  assert.equal((await post('/api/admin/session',{password:'private-admin-pass'})).status,400)
  const session=await post('/api/admin/session',{email:'admin@example.com',password:'secret-password'})
  assert.equal(session.status,200)
  const {token,method}=await session.json()
  assert.equal(method,'supabase')
  assert.equal(token,'supabase-admin-token')

  assert.equal((await fetch(url+'/api/admin/overview',{headers:{Authorization:'Bearer '+token}})).status,200)
  const forbidden=await fetch(url+'/api/admin/overview',{headers:{Authorization:'Bearer supabase-nonadmin-token'}})
  assert.equal(forbidden.status,403)
  assert.match(await forbidden.text(),/access to task management/)
  assert.equal((await fetch(url+'/api/admin/overview',{headers:{Authorization:'Bearer invalid-token'}})).status,401)
})
