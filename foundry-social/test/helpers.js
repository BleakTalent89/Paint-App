import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import sharp from 'sharp'
import { openDb, setSetting } from '../server/db.js'
import { instagram } from '../server/instagram.js'
import { scheduler } from '../server/scheduler.js'
import { createApp } from '../server/app.js'

export const PASSWORD = 'correct-horse-battery'
export const DRAFT = {
  options: [{ angle: 'the object', text: 'Cast in shadow.' }, { angle: 'the making', text: 'Forty hours of sculpting.' }, { angle: 'on the table', text: 'Ready for the front line.' }],
  recommended: 1, reason: 'Shows the craft.', hashtags: ['resinprinting', 'miniatures'],
}

// Stands in for Instagram. `behave` lets a test make it misbehave.
export async function fakeInstagram(behave = {}) {
  const calls = []
  let n = 0
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const url = new URL(req.url, 'http://x')
    const call = { method: req.method, path: url.pathname.replace('/v25.0/', ''), body: raw ? JSON.parse(raw) : null, auth: req.headers.authorization }
    calls.push(call)
    const send = (body, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    if (call.path === 'me') return call.auth === 'Bearer good-token' ? send({ user_id: '17', username: 'test_foundry' }) : send({ error: { message: 'Invalid token' } }, 400)
    if (call.path.endsWith('/media_publish')) {
      if (behave.publish === 'hang-up') return req.socket.destroy()
      if (behave.publish === 'reject') return send({ error: { message: 'Daily limit reached' } }, 400)
      return send({ id: 'media-1' })
    }
    if (call.path.endsWith('/media')) return send({ id: `container-${++n}` })
    if (url.searchParams.get('fields') === 'permalink') return send({ permalink: 'https://www.instagram.com/p/abc/' })
    if (url.searchParams.get('fields') === 'status_code') return send({ status_code: behave.after || 'FINISHED' })
    return send({ status_code: behave.container || 'FINISHED' })
  }).listen(0)
  await once(server, 'listening')
  return { calls, base: `http://localhost:${server.address().port}`, close: () => server.close(), published: () => calls.filter(c => c.path.endsWith('/media_publish')) }
}

export async function setup(t, { behave, connect = true, hasClaude = false } = {}) {
  const fake = await fakeInstagram(behave)
  const config = {
    password: PASSWORD, dataDir: mkdtempSync(join(tmpdir(), 'foundry-')), publicUrl: 'http://localhost', allowHttpMedia: true,
    hasClaude, igBase: fake.base, igVersion: 'v25.0', ntfyUrl: '',
  }
  const db = openDb(config.dataDir)
  setSetting(db, 'timezone', 'America/New_York')
  setSetting(db, 'autofill', 'off')
  if (connect) db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?)').run('obsidian', '17', 'test_foundry', 'good-token', Date.now(), Date.now() + 5e9)
  const ig = instagram(config, { pollMs: 1, maxPolls: 3 })
  const alerts = []
  const jobs = scheduler({ db, config, ig, notify: async m => alerts.push(m) })
  const server = createApp({ db, config, ig }).listen(0)
  await once(server, 'listening')
  config.publicUrl = `http://localhost:${server.address().port}`
  t.after(() => { server.close(); server.closeAllConnections(); fake.close(); db.close() })

  let cookie = ''
  const api = async (method, path, body, headers = {}) => {
    const raw = Buffer.isBuffer(body)
    const res = await fetch(config.publicUrl + path, {
      method, headers: { cookie, ...(body && !raw && { 'Content-Type': 'application/json' }), ...headers }, body: raw ? body : body && JSON.stringify(body),
    })
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    const type = res.headers.get('content-type') || ''
    return { status: res.status, type, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) }
  }
  const login = () => api('POST', '/api/login', { password: PASSWORD, timezone: 'America/New_York' })
  const picture = (width = 800, height = 800, background = '#331144') => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
  const upload = async (pictures, extra = {}) => {
    const { body: { id } } = await api('POST', '/api/assets', { brand: 'obsidian', ...extra })
    for (const p of pictures) await api('PUT', `/api/assets/${id}/files`, p)
    await api('POST', `/api/assets/${id}/finish`)
    return id
  }
  const state = async () => (await api('GET', '/api/state')).body
  const newPost = async (pictures, extra) => {
    const assetId = await upload(pictures || [await picture()], extra)
    const { body: { id } } = await api('POST', '/api/posts', { assetId })
    return (await state()).posts.find(p => p.id === id)
  }
  const approve = (post, extra = {}) => api('POST', `/api/posts/${post.id}/approve`, { version: post.version, caption: 'A real caption.', hashtags: ['miniatures'], scheduledAt: Date.now(), ...extra })
  const delivery = async (id, platform) => (await state()).posts.find(p => p.id === id).deliveries.find(d => d.platform === platform)
  return { fake, config, db, ig, jobs, alerts, api, login, picture, upload, state, newPost, approve, delivery }
}
