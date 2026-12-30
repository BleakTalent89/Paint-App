import test from 'node:test'
import assert from 'node:assert/strict'
import { DRAFT, setup } from './helpers.js'
import { checkPost, isBlocked } from '../server/rules.js'
import { upcomingSlots, zonedToUtc } from '../server/time.js'
import { fillWeek } from '../server/posts.js'
import { setSetting } from '../server/db.js'

const check = (caption, extra = {}) => checkPost({ caption, hashtags: [], ...extra })

test('trademarks are blocked in captions and hashtags, ordinary words are not', () => {
  for (const c of ['Fits your Space Marines', 'warhammer ready', 'Great for 40K', 'Built for T\u2019au players']) assert.ok(isBlocked(check(c)), c)
  assert.ok(isBlocked(check('Fine.', { hashtags: ['warhammercommunity'] })))
  assert.ok(isBlocked(check('Fine #wh40k')))
  for (const c of ['Works like a charm', 'Forks and knives', '28mm to 32mm heroic scale', 'A dark angel of oak']) assert.ok(!isBlocked(check(c)), c)
})

test('hashtag and length limits', () => {
  assert.ok(isBlocked(check('Hi #one #two', { hashtags: ['a', 'b', 'c', 'd'] })))
  assert.ok(!isBlocked(check('Hi', { hashtags: ['a', 'b', 'c', 'd', 'e'] })))
  assert.ok(isBlocked(check('x'.repeat(2201))))
  assert.ok(isBlocked(check('  ')))
})

test('unconfirmed prices and availability get a warning', () => {
  assert.equal(check('Only $20').length, 1)
  assert.equal(check('Only $20', { product: { offer: '$20', available: 1 } }).length, 0)
  assert.equal(check('Order now', { product: { available: 0 } }).length, 1)
  assert.equal(check('Order now', { product: { available: 1 } }).length, 0)
})

test('slot times follow the local clock through a clock change', () => {
  assert.equal(new Date(zonedToUtc('America/New_York', 2026, 1, 6, 18, 0)).toISOString(), '2026-01-06T23:00:00.000Z')
  assert.equal(new Date(zonedToUtc('America/New_York', 2026, 7, 7, 18, 0)).toISOString(), '2026-07-07T22:00:00.000Z')
  const sundays = upcomingSlots([{ weekday: 0, time: '18:00', goal: 'sales' }], 'America/New_York', Date.UTC(2026, 2, 1, 5), 8)
  assert.deepEqual(sundays.map(s => new Date(s.at).toISOString()), ['2026-03-01T23:00:00.000Z', '2026-03-08T22:00:00.000Z'])
})

test('everything private needs a login, and guessing is limited', async t => {
  const s = await setup(t)
  assert.equal((await s.api('GET', '/api/state')).status, 401)
  assert.equal((await s.api('GET', '/api/assets/1/view/0')).status, 401)
  assert.equal((await s.api('GET', `/public/${Date.now() + 9e6}/abc/1/0.jpg`)).status, 404)
  for (let i = 0; i < 10; i++) assert.equal((await s.api('POST', '/api/login', { password: 'nope' })).status, 401)
  assert.equal((await s.login()).status, 429)
})

test('the Instagram token never reaches the browser', async t => {
  const s = await setup(t, { connect: false }); await s.login()
  assert.equal((await s.api('POST', '/api/accounts/obsidian', { token: 'bad' })).status, 400)
  assert.equal((await s.api('POST', '/api/accounts/obsidian', { token: 'good-token' })).body.username, 'test_foundry')
  assert.ok(!JSON.stringify(await s.state()).includes('good-token'))
  assert.equal((await s.api('POST', '/api/accounts/ferrule', { token: 'good-token' })).status, 400) // one account, one brand
})

test('files that are not pictures or video are refused', async t => {
  const s = await setup(t); await s.login()
  const { body: { id } } = await s.api('POST', '/api/assets', { brand: 'obsidian' })
  assert.equal((await s.api('PUT', `/api/assets/${id}/files`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).status, 400)
  assert.equal((await s.api('PUT', `/api/assets/${id}/files`, Buffer.from('hello'))).status, 400)
  const heic = await s.api('PUT', `/api/assets/${id}/files`, Buffer.from('\0\0\0\x18ftypheic\0\0\0\0'))
  assert.match(heic.body.error, /HEIC/)
})

test('filling the week uses each upload once and leaves everything unapproved', async t => {
  const s = await setup(t, { hasClaude: true }); await s.login()
  await s.api('POST', '/api/products', { brand: 'obsidian', name: 'Test Pack', available: false })
  const productId = (await s.state()).products[0].id
  for (let i = 0; i < 5; i++) await s.upload([await s.picture()], { productId })
  const asked = []
  const write = async (_c, context) => { asked.push(context); return DRAFT }
  assert.equal(await fillWeek(s.db, s.config, write), 3) // three weekly slots
  assert.equal(await fillWeek(s.db, s.config, write), 0)
  const { posts } = await s.state()
  assert.ok(posts.every(p => p.status === 'review' && p.caption === DRAFT.options[1].text))
  assert.equal(new Set(posts.map(p => p.asset_id)).size, 3)
  assert.ok(asked.every(c => c.goal !== 'sales'), 'no sales posts for something that is not on sale')
})

test('the daily fill waits for a time zone and runs once a day', async t => {
  const s = await setup(t, { hasClaude: true })
  setSetting(s.db, 'autofill', 'on')
  const { scheduler } = await import('../server/scheduler.js')
  let runs = 0
  const jobs = scheduler({ db: s.db, config: s.config, ig: s.ig, notify: async () => {}, fill: async () => { runs++; return 0 } })
  await jobs.tick(Date.UTC(2026, 5, 1, 11)) // 7am in New York
  assert.equal(runs, 0)
  await jobs.tick(Date.UTC(2026, 5, 1, 13)); await jobs.tick(Date.UTC(2026, 5, 1, 15))
  assert.equal(runs, 1)
})
