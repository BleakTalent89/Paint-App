import express from 'express'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getAsset, getBrand, getPost, getProduct, getSetting, listAssets, listPosts, setSetting, tx } from './db.js'
import { UserError, mediaPath, renderForInstagram, savePoster, saveUpload } from './media.js'
import { checkPost } from './rules.js'
import { same, sessionToken, validMediaUrl, validSession } from './links.js'
import { isTimeZone } from './time.js'
import { GOALS, assertEditable, createPost, deliveriesFor, fillWeek, rewritePost, savePost } from './posts.js'

const COOKIE = 'fs_session'
const SESSION_DAYS = 30
const text = (value, max) => String(value ?? '').trim().slice(0, max)

export function createApp({ db, config, ig, tick }) {
  const app = express()
  const secret = getSetting(db, 'secret')
  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex' })
    next()
  })

  app.get('/healthz', (_req, res) => res.send('ok'))

  // The only media reachable without logging in: signed links that expire after two hours.
  app.get('/public/:expires/:signature/:assetId/:file', async (req, res) => {
    const { expires, signature, assetId, file } = req.params
    const index = Number.parseInt(file, 10)
    if (!validMediaUrl(secret, { expires, signature, assetId, index })) return res.sendStatus(404)
    const asset = getAsset(db, assetId)
    const item = asset?.files[index]
    if (!item) return res.sendStatus(404)
    if (item.kind === 'image') return res.type('jpg').sendFile(await renderForInstagram(config.dataDir, asset, index))
    res.type(item.mime).sendFile(mediaPath(config.dataDir, item.name))
  })

  // ---- login ----
  const misses = new Map()
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.publicUrl.startsWith('https://'), path: '/' }

  app.post('/api/login', express.json({ limit: '10kb' }), (req, res) => {
    const recent = (misses.get(req.ip) || []).filter(t => t > Date.now() - 15 * 60_000)
    if (recent.length >= 10) throw new UserError('Too many tries. Wait 15 minutes.', 429)
    if (!same(req.body?.password ?? '', config.password)) {
      misses.set(req.ip, [...recent, Date.now()])
      throw new UserError('Wrong password.', 401)
    }
    misses.delete(req.ip)
    if (!getSetting(db, 'timezone') && isTimeZone(req.body.timezone)) setSetting(db, 'timezone', req.body.timezone)
    const maxAge = SESSION_DAYS * 86_400_000
    res.cookie(COOKIE, sessionToken(secret, config.password, Date.now() + maxAge), { ...cookieOptions, maxAge }).json({ ok: true })
  })

  app.use('/api', (req, _res, next) => {
    const cookie = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))
    if (!validSession(secret, config.password, decodeURIComponent(cookie?.slice(COOKIE.length + 1) || ''))) throw new UserError('Log in first.', 401)
    next()
  })
  app.post('/api/logout', (_req, res) => res.clearCookie(COOKIE, cookieOptions).json({ ok: true }))

  // ---- uploads (raw file bodies, so this sits before the JSON parser) ----
  const draftAsset = id => {
    const asset = getAsset(db, id)
    if (!asset || asset.ready) throw new UserError('That upload was not found.', 404)
    return asset
  }
  const saveFiles = (id, files) => db.prepare('UPDATE assets SET files = ? WHERE id = ?').run(JSON.stringify(files), id)

  app.put('/api/assets/:id/files', async (req, res) => {
    if (draftAsset(req.params.id).files.length >= 10) throw new UserError('Ten files is the most one post can hold.')
    const file = await saveUpload(config.dataDir, req)
    const files = [...draftAsset(req.params.id).files, file]
    saveFiles(req.params.id, files)
    res.json({ index: files.length - 1, kind: file.kind })
  })
  app.put('/api/assets/:id/files/:index/poster', express.raw({ type: 'image/jpeg', limit: '10mb' }), async (req, res) => {
    const asset = draftAsset(req.params.id)
    const file = asset.files[Number(req.params.index)]
    if (file?.kind !== 'video' || !Buffer.isBuffer(req.body)) throw new UserError('Could not read a still from that video.')
    file.poster = await savePoster(config.dataDir, req.body)
    saveFiles(asset.id, asset.files)
    res.json({ ok: true })
  })

  app.use('/api', express.json({ limit: '200kb' }))

  // ---- everything the screens need ----
  app.get('/api/state', (_req, res) => {
    const assets = listAssets(db)
    const byId = new Map(assets.map(a => [a.id, a]))
    const used = new Set(db.prepare('SELECT asset_id FROM posts').all().map(p => p.asset_id))
    const accounts = db.prepare('SELECT brand, username, expires_at FROM accounts').all() // never the token
    res.json({
      now: Date.now(),
      timezone: getSetting(db, 'timezone') || null,
      autofill: getSetting(db, 'autofill') !== 'off',
      setup: { claude: config.hasClaude, online: config.publicUrl.startsWith('https://'), alerts: Boolean(config.ntfyUrl) },
      brands: db.prepare('SELECT * FROM brands ORDER BY id DESC').all().map(b => ({ ...b, account: accounts.find(a => a.brand === b.id) || null })),
      products: db.prepare('SELECT * FROM products WHERE archived = 0 ORDER BY name').all(),
      slots: db.prepare('SELECT * FROM slots ORDER BY weekday, time').all(),
      assets: assets.filter(a => !a.archived).map(a => ({ ...a, used: used.has(a.id) })),
      posts: listPosts(db).map(p => {
        const asset = byId.get(p.asset_id)
        const product = getProduct(db, asset.product_id)
        return {
          ...p, asset, product: product || null, deliveries: deliveriesFor(db, p.id),
          checks: checkPost({ caption: p.caption, hashtags: p.hashtags, product }),
        }
      }),
    })
  })

  // ---- media for the screens ----
  app.get('/api/assets/:id/view/:index', async (req, res) => {
    const asset = getAsset(db, req.params.id)
    const index = Number(req.params.index)
    const file = asset?.files[index]
    if (!file) return res.sendStatus(404)
    res.set('Cache-Control', 'private, max-age=86400')
    if (req.query.original) {
      return res.type(file.mime).set('Content-Disposition', `inline; filename="post-${asset.id}-${index + 1}.${file.name.split('.').pop()}"`)
        .sendFile(mediaPath(config.dataDir, file.name))
    }
    if (file.kind === 'image') return res.type('jpg').sendFile(await renderForInstagram(config.dataDir, asset, index))
    if (!file.poster) return res.sendStatus(404)
    res.type('jpg').sendFile(mediaPath(config.dataDir, file.poster))
  })

  const productFor = (id, brand) => {
    if (!id) return null
    const product = getProduct(db, id)
    if (!product || product.archived || product.brand !== brand) throw new UserError('Pick a product from the same brand.')
    return product.id
  }

  app.post('/api/assets', (req, res) => {
    const { brand, note, productId } = req.body
    if (!getBrand(db, brand)) throw new UserError('Pick a brand.')
    const { lastInsertRowid } = db.prepare('INSERT INTO assets (brand, product_id, note, created_at) VALUES (?, ?, ?, ?)')
      .run(brand, productFor(productId, brand), text(note, 1000), Date.now())
    res.json({ id: Number(lastInsertRowid) })
  })
  app.post('/api/assets/:id/finish', (req, res) => {
    if (!draftAsset(req.params.id).files.length) throw new UserError('Nothing was uploaded.')
    db.prepare('UPDATE assets SET ready = 1 WHERE id = ?').run(req.params.id)
    res.json({ ok: true })
  })
  app.delete('/api/assets/:id', (req, res) => {
    db.prepare('UPDATE assets SET archived = 1 WHERE id = ?').run(req.params.id)
    res.json({ ok: true })
  })

  // ---- posts ----
  app.post('/api/posts', async (req, res) => res.json({ id: await createPost(db, config, req.body) }))
  app.post('/api/fill-week', async (_req, res) => {
    if (!config.hasClaude) throw new UserError('Caption writing is not set up yet. Add ANTHROPIC_API_KEY first.')
    res.json({ made: await fillWeek(db, config) })
  })
  app.post('/api/posts/:id/save', (req, res) => {
    savePost(db, req.params.id, req.body)
    res.json({ ok: true })
  })
  app.post('/api/posts/:id/approve', (req, res) => {
    savePost(db, req.params.id, req.body, { approve: true })
    tick?.()
    res.json({ ok: true })
  })
  app.post('/api/posts/:id/rewrite', async (req, res) => {
    await rewritePost(db, config, req.params.id, req.body.feedback)
    res.json({ ok: true })
  })
  app.post('/api/posts/:id/reject', (req, res) => {
    tx(db, () => {
      assertEditable(db, getPost(db, req.params.id))
      db.prepare("UPDATE posts SET status = 'rejected', version = version + 1 WHERE id = ?").run(req.params.id)
    })
    res.json({ ok: true })
  })

  // ---- finishing off individual deliveries ----
  const moveDelivery = (id, from, to, extra = '') => {
    const marks = from.map(() => '?').join(', ')
    const { changes } = db.prepare(`UPDATE deliveries SET status = ?, error = '' ${extra} WHERE id = ? AND status IN (${marks})`).run(to, id, ...from)
    if (!changes) throw new UserError('That post has already moved on. Refresh to see where it is.', 409)
  }
  app.post('/api/deliveries/:id/retry', (req, res) => {
    moveDelivery(req.params.id, ['failed', 'unsure'], 'waiting', `, retried_at = ${Date.now()}`)
    tick?.()
    res.json({ ok: true })
  })
  app.post('/api/deliveries/:id/posted', (req, res) => {
    moveDelivery(req.params.id, ['ready', 'unsure'], 'posted', `, posted_at = ${Date.now()}`)
    res.json({ ok: true })
  })
  app.post('/api/deliveries/:id/skip', (req, res) => {
    moveDelivery(req.params.id, ['ready', 'failed'], 'skipped')
    res.json({ ok: true })
  })

  // ---- products, brands, schedule ----
  const productFields = body => {
    const link = text(body.link, 500)
    if (link && !/^https:\/\/\S+$/.test(link)) throw new UserError('The product link should start with https://')
    if (!text(body.name, 120)) throw new UserError('Give the product a name.')
    return [text(body.name, 120), body.available ? 1 : 0, link, text(body.offer, 300), text(body.notes, 2000)]
  }
  app.post('/api/products', (req, res) => {
    if (!getBrand(db, req.body.brand)) throw new UserError('Pick a brand.')
    db.prepare('INSERT INTO products (name, available, link, offer, notes, brand) VALUES (?, ?, ?, ?, ?, ?)').run(...productFields(req.body), req.body.brand)
    res.json({ ok: true })
  })
  app.post('/api/products/:id', (req, res) => {
    db.prepare('UPDATE products SET name = ?, available = ?, link = ?, offer = ?, notes = ? WHERE id = ?').run(...productFields(req.body), req.params.id)
    res.json({ ok: true })
  })
  app.delete('/api/products/:id', (req, res) => {
    db.prepare('UPDATE products SET archived = 1 WHERE id = ?').run(req.params.id)
    res.json({ ok: true })
  })
  app.post('/api/brands/:id', (req, res) => {
    const link = text(req.body.link, 500)
    if (link && !/^https:\/\/\S+$/.test(link)) throw new UserError('The store link should start with https://')
    db.prepare('UPDATE brands SET about = ?, link = ? WHERE id = ?').run(text(req.body.about, 3000), link, req.params.id)
    res.json({ ok: true })
  })
  app.post('/api/slots', (req, res) => {
    const { brand, slots } = req.body
    if (!getBrand(db, brand) || !Array.isArray(slots) || slots.length > 50) throw new UserError('Could not read that schedule.')
    for (const s of slots) {
      const good = Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6 && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) && GOALS.includes(s.goal)
      if (!good) throw new UserError('Each slot needs a day, a time and a goal.')
    }
    tx(db, () => {
      db.prepare('DELETE FROM slots WHERE brand = ?').run(brand)
      for (const s of slots) db.prepare('INSERT INTO slots (brand, weekday, time, goal) VALUES (?, ?, ?, ?)').run(brand, s.weekday, s.time, s.goal)
    })
    res.json({ ok: true })
  })
  app.post('/api/settings', (req, res) => {
    if ('autofill' in req.body) setSetting(db, 'autofill', req.body.autofill ? 'on' : 'off')
    if ('timezone' in req.body) {
      if (!isTimeZone(req.body.timezone)) throw new UserError('That time zone was not recognised.')
      setSetting(db, 'timezone', req.body.timezone)
    }
    res.json({ ok: true })
  })

  // ---- Instagram connection ----
  app.post('/api/accounts/:brand', async (req, res) => {
    if (!getBrand(db, req.params.brand)) throw new UserError('Pick a brand.')
    const token = text(req.body.token, 1000)
    if (!token) throw new UserError('Paste the access token first.')
    const me = await ig.profile(token).catch(err => { throw new UserError(`Instagram said no: ${err.message}`) })
    const other = db.prepare('SELECT brand FROM accounts WHERE ig_user_id = ? AND brand != ?').get(me.userId, req.params.brand)
    if (other) throw new UserError(`@${me.username} is already connected to ${getBrand(db, other.brand).name}.`)
    db.prepare('INSERT OR REPLACE INTO accounts (brand, ig_user_id, username, token, refreshed_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(req.params.brand, me.userId, me.username, token, Date.now(), Date.now() + 60 * 86_400_000)
    res.json({ username: me.username })
  })
  app.delete('/api/accounts/:brand', (req, res) => {
    db.prepare('DELETE FROM accounts WHERE brand = ?').run(req.params.brand)
    res.json({ ok: true })
  })

  app.use('/api', (_req, _res) => { throw new UserError('Not found.', 404) })

  const dist = join(import.meta.dirname, '..', 'dist')
  if (existsSync(dist)) {
    app.use(express.static(dist))
    app.get('/{*path}', (_req, res) => res.sendFile(join(dist, 'index.html')))
  }

  app.use((err, _req, res, _next) => {
    if (res.headersSent) return res.destroy()
    const known = err instanceof UserError || (err.status >= 400 && err.status < 500)
    if (!known) console.error(err)
    res.status(known ? err.status : 500).json({ error: known ? err.message : 'Something went wrong on the server.' })
  })
  return app
}
