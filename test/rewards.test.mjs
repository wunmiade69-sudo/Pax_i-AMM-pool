import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Wallet} from 'ethers'
import {Rewards, purchaseTotal} from '../server/rewards.mjs'

const dir = mkdtempSync(join(tmpdir(), 'goke-rewards-'))
const wallet = new Wallet('0x' + '11'.repeat(32))
const other = new Wallet('0x' + '22'.repeat(32))
let now = Date.UTC(2026, 11, 30, 12)
let store
const setup = () => new Rewards({dir, now: () => now, secret: 's'.repeat(40), ipSecret: 'i'.repeat(40)})
const signIn = (rewards, account) => {
  const request = rewards.nonce(account.address)
  return rewards.login(account.address, account.signMessageSync(request.message))
}
test.beforeEach(() => {
  store?.close()
  rmSync(dir, {recursive: true, force: true})
  now = Date.UTC(2026, 11, 30, 12)
  store = setup()
})
test.after(() => { store.close(); rmSync(dir, {recursive: true, force: true}) })

test('saved campaign and rate survive server restart',()=>{
  store.updateCampaigns({xProfile:'https://x.com/example'})
  store.setRate('2')
  store.close()
  store=setup()
  assert.equal(store.campaigns().xProfile,'https://x.com/example')
  assert.equal(store.setting('rate'),'2000000000000000000')
})

test('wallet sign-in verifies control and sessions cannot be forged or replayed', () => {
  const request = store.nonce(wallet.address)
  const signature = wallet.signMessageSync(request.message)
  assert.equal(store.verifyToken(store.login(wallet.address, signature).token, 'user'), wallet.address.toLowerCase())
  assert.throws(() => store.login(wallet.address, signature), /new sign-in/)
  const second = store.nonce(wallet.address)
  assert.throws(() => store.login(other.address, wallet.signMessageSync(second.message)), /new sign-in/)
  assert.equal(store.verifyToken(store.login(wallet.address, wallet.signMessageSync(second.message)).token, 'admin'), null)
})

test('daily check-in credits once and awards a seven-day bonus only once', () => {
  assert.throws(() => store.checkin(other.address), /Only confirmed GOKE presale buyers/)
  store.markBuyer(other.address, '0x' + 'aa'.repeat(32), 123)
  assert.equal(store.checkin(other.address).awarded, 10)
  assert.throws(() => store.checkin(other.address), /Already checked in/)
  for (let day = 1; day <= 6; day++) {
    now += 86400000
    assert.equal(store.checkin(other.address).awarded, day === 6 ? 110 : 10)
  }
  assert.equal(store.view(other.address).points, 170)
  assert.equal(store.view(other.address).streak, 7)
  store = setup()
  assert.equal(store.view(other.address).buyer, true)
  assert.equal(store.view(other.address).points, 170)
  now += 2 * 86400000
  assert.equal(store.checkin(other.address).streak, 1)
})

test('task point values can be changed within limits and apply to future rewards', () => {
  assert.deepEqual(store.points(), {checkin: 10, social: 50, streak: 100})
  assert.throws(() => store.setPoints({checkin: '0'}), /between 1 and 1000/)
  assert.throws(() => store.setPoints({streak: '-5'}), /whole number/)
  assert.throws(() => store.setPoints({social: '1001'}), /between 1 and 1000/)
  assert.deepEqual(store.setPoints({checkin: '25', streak: '250', social: '75'}), {checkin: 25, social: 75, streak: 250})
  store.close()
  store = setup()
  assert.deepEqual(store.points(), {checkin: 25, social: 75, streak: 250})
  store.markBuyer(wallet.address, '0x' + 'ac'.repeat(32), 126)
  assert.equal(store.checkin(wallet.address).awarded, 25)
  store.updateCampaigns({xProfile: 'https://x.com/GokeToken'})
  store.submitTask(wallet.address, {type: 'x-follow', handle: '@GokeToken'})
  const task = store.tasksFor(wallet.address).find(row => row.type === 'x-follow')
  store.review(task.id, 'approve')
  assert.equal(store.view(wallet.address).points, 100)
  assert.equal(store.catalog()[0].reward, 75)
})

test('social tasks stay pending, reject duplicate claims and credit only after approval', () => {
  store.markBuyer(wallet.address, '0x' + 'ab'.repeat(32), 123)
  store.markBuyer(other.address, '0x' + 'cd'.repeat(32), 124)
  store.updateCampaigns({xProfile: 'https://x.com/GokeToken', xPost: 'https://x.com/GokeToken/status/1234?utm_source=test', telegram: 'https://t.me/GokeCommunity', hashtag: 'Goke'})
  assert.equal(store.submitTask(wallet.address, {type: 'x-follow', handle: '@GokeToken'}).status, 'pending')
  now += 2500
  store.submitTask(wallet.address, {type: 'x-post', handle: 'goketoken', url: 'https://twitter.com/GokeToken/status/567', text: 'Launching #goke with updates'})
  assert.throws(() => store.submitTask(other.address, {type: 'x-comment', handle: 'goketoken', text: 'Great project'}), /another wallet/)
  store.submitTask(other.address, {type: 'x-comment', handle: 'other_user', text: 'Great project'})
  now += 2500
  assert.throws(() => store.submitTask(other.address, {type: 'x-repost', handle: 'third_user'}), /same X username/)
  now += 2500
  assert.throws(() => store.submitTask(wallet.address, {type: 'x-follow', handle: 'goketoken'}), /already submitted/)
  assert.equal(store.view(wallet.address).points, 0)
  const task = store.tasksFor(wallet.address).find(row => row.type === 'x-follow')
  store.review(task.id, 'approve')
  assert.equal(store.view(wallet.address).points, 50)
  assert.throws(() => store.review(task.id, 'approve'), /already been reviewed/)
  store.setRate('2.5')
  assert.equal(store.view(wallet.address).gokeWei, '125000000000000000')
  assert.equal(store.view(other.address).gokeWei, '0')
})

test('network concentration flags accounts, frozen accounts cannot submit, CSV neutralizes formulas', () => {
  let account
  for (let i = 0; i < 6; i++) {
    account = i === 0 ? wallet : Wallet.createRandom()
    signIn(store, account)
    store.noteNetwork(account.address.toLowerCase(), '127.0.0.1')
  }
  assert.deepEqual(store.view(account.address).risk, ['shared_network'])
  store.markBuyer(account.address, '0x' + 'ef'.repeat(32), 125)
  store.freeze(account.address, true)
  assert.throws(() => store.checkin(account.address), /paused/)
  const csv = store.exportCsv()
  assert.match(csv, /^"wallet","points"/)
  assert.match(csv, /shared_network/)
  assert.ok(csv.endsWith('\r\n'))
})
