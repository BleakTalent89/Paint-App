import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { setup } from './helpers.js'
import { scheduler } from '../server/scheduler.js'

test('nothing goes out until it is approved', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost()
  s.db.prepare('UPDATE posts SET scheduled_at = ? WHERE id = ?').run(Date.now() - 1000, post.id)
  await s.jobs.tick()
  assert.equal(s.fake.calls.length, 0)
  assert.equal((await s.delivery(post.id, 'tiktok')).status, 'waiting')
})

test('an approved post goes to Instagram once and TikTok waits for a person', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost()
  assert.equal((await s.approve(post)).status, 200)
  await s.jobs.tick(); await s.jobs.tick()
  assert.equal(s.fake.published().length, 1)
  const create = s.fake.calls.find(c => c.path === '17/media')
  assert.equal(create.body.caption, 'A real caption.\n\n#miniatures')
  assert.equal(create.auth, 'Bearer good-token')
  const image = await fetch(create.body.image_url) // the way Instagram fetches it: no login
  assert.equal(image.headers.get('content-type'), 'image/jpeg')
  assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).format, 'jpeg')
  const ig = await s.delivery(post.id, 'instagram')
  assert.equal(ig.status, 'posted')
  assert.equal(ig.permalink, 'https://www.instagram.com/p/abc/')
  assert.equal((await s.delivery(post.id, 'tiktok')).status, 'ready')
})

test('editing an approved post takes the approval away', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost()
  await s.approve(post, { scheduledAt: Date.now() + 60_000 })
  const saved = (await s.state()).posts[0]
  assert.equal(saved.status, 'approved')
  await s.api('POST', `/api/posts/${post.id}/save`, { version: saved.version, caption: 'Changed.' })
  assert.equal((await s.state()).posts[0].status, 'review')
  await s.jobs.tick(Date.now() + 120_000)
  assert.equal(s.fake.calls.length, 0)
})

test('approval is refused if the post changed after it was opened', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost()
  await s.api('POST', `/api/posts/${post.id}/save`, { version: post.version, caption: 'Different words.' })
  assert.equal((await s.approve(post)).status, 409)
})

test('if Instagram never confirms, it asks a person and does not post again', async t => {
  const s = await setup(t, { behave: { publish: 'hang-up' } }); await s.login()
  const post = await s.newPost()
  await s.approve(post)
  await s.jobs.tick(); await s.jobs.tick()
  assert.equal((await s.delivery(post.id, 'instagram')).status, 'unsure')
  assert.equal(s.fake.published().length, 1)
  assert.equal((await s.api('POST', `/api/posts/${post.id}/save`, { version: 2, caption: 'x' })).status, 409)
})

test('a lost answer is settled by asking Instagram what happened', async t => {
  const s = await setup(t, { behave: { publish: 'hang-up', after: 'PUBLISHED' } }); await s.login()
  const post = await s.newPost()
  await s.approve(post); await s.jobs.tick()
  assert.equal((await s.delivery(post.id, 'instagram')).status, 'posted')
})

test('a clear refusal is shown and can be tried again, even much later', async t => {
  const behave = { publish: 'reject' }
  const s = await setup(t, { behave }); await s.login()
  const post = await s.newPost()
  await s.approve(post); await s.jobs.tick()
  const failed = await s.delivery(post.id, 'instagram')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'Daily limit reached')
  s.db.prepare('UPDATE posts SET scheduled_at = ? WHERE id = ?').run(Date.now() - 3 * 86_400_000, post.id)
  behave.publish = null
  await s.api('POST', `/api/deliveries/${failed.id}/retry`)
  await s.jobs.tick()
  assert.equal((await s.delivery(post.id, 'instagram')).status, 'posted')
})

test('a restart in the middle of posting never posts twice', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost()
  await s.approve(post)
  s.db.prepare("UPDATE deliveries SET status = 'publishing' WHERE platform = 'instagram'").run()
  await scheduler({ db: s.db, config: s.config, ig: s.ig, notify: async () => {} }).tick()
  assert.equal((await s.delivery(post.id, 'instagram')).status, 'unsure')
  assert.equal(s.fake.published().length, 0)
})

test('a post missed while offline is held back', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost()
  await s.approve(post)
  await s.jobs.tick(Date.now() + 7 * 3_600_000)
  assert.equal((await s.delivery(post.id, 'instagram')).status, 'failed')
  assert.equal(s.fake.calls.length, 0)
})

test('without a connected account it says so', async t => {
  const s = await setup(t, { connect: false }); await s.login()
  const post = await s.newPost()
  await s.approve(post); await s.jobs.tick()
  assert.match((await s.delivery(post.id, 'instagram')).error, /not connected/)
})

test('several pictures become one carousel, all in the same shape', async t => {
  const s = await setup(t); await s.login()
  const post = await s.newPost([await s.picture(1000, 1250), await s.picture(1600, 900)])
  await s.approve(post); await s.jobs.tick()
  const creates = s.fake.calls.filter(c => c.path === '17/media').map(c => c.body)
  assert.equal(creates.length, 3)
  assert.ok(creates[0].is_carousel_item && creates[1].is_carousel_item)
  assert.equal(creates[2].media_type, 'CAROUSEL')
  assert.equal(creates[2].children, 'container-1,container-2')
  for (const c of creates.slice(0, 2)) {
    const meta = await sharp(Buffer.from(await (await fetch(c.image_url)).arrayBuffer())).metadata()
    assert.ok(Math.abs(meta.width / meta.height - 0.8) < 0.01, `${meta.width}x${meta.height}`)
  }
})
