import { getAsset, getPost, getSetting, setSetting } from './db.js'
import { renderForInstagram } from './media.js'
import { fullText } from './rules.js'
import { mediaUrl } from './links.js'
import { localDay } from './time.js'
import { fillWeek } from './posts.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const TOO_LATE = 6 * HOUR

export function scheduler({ db, config, ig, notify, fill = fillWeek }) {
  const setDelivery = (id, fields) => {
    const keys = Object.keys(fields)
    db.prepare(`UPDATE deliveries SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), id)
  }

  // If the app stopped mid-post there is no way to know whether it went out, so a person has to look.
  db.prepare("UPDATE deliveries SET status = 'unsure', error = 'The app restarted while this was posting.' WHERE status = 'publishing'").run()

  async function toInstagram(delivery) {
    const post = getPost(db, delivery.post_id)
    const account = db.prepare('SELECT * FROM accounts WHERE brand = ?').get(post.brand)
    if (!account) return setDelivery(delivery.id, { status: 'failed', error: 'Instagram is not connected. Connect it in Settings, then try again.' })
    if (!config.publicUrl.startsWith('https://') && !config.allowHttpMedia) {
      return setDelivery(delivery.id, { status: 'failed', error: 'Instagram can only fetch media once the app is online at an https address (PUBLIC_URL).' })
    }

    let container
    try {
      const asset = getAsset(db, post.asset_id)
      const media = []
      for (const [i, file] of asset.files.entries()) {
        if (file.kind === 'image') await renderForInstagram(config.dataDir, asset, i)
        const ext = file.kind === 'image' ? 'jpg' : file.name.split('.').pop()
        media.push({ kind: file.kind, url: mediaUrl(config, getSetting(db, 'secret'), asset.id, i, ext) })
      }
      container = await ig.prepare(account, { media, caption: fullText(post.caption, post.hashtags) })
      setDelivery(delivery.id, { container_id: container })
    } catch (err) {
      // Nothing is public yet at this stage, so this is safe to try again.
      return setDelivery(delivery.id, { status: 'failed', error: err.message })
    }

    let mediaId = null
    try {
      mediaId = await ig.publish(account, container)
    } catch (err) {
      if (err.rejected) return setDelivery(delivery.id, { status: 'failed', error: err.message })
      const published = await ig.wasPublished(account, container).catch(() => false)
      if (!published) return setDelivery(delivery.id, { status: 'unsure', error: 'Instagram did not confirm whether this went out.' })
    }
    setDelivery(delivery.id, { status: 'posted', error: '', external_id: mediaId, posted_at: Date.now() })
    if (mediaId) {
      const permalink = await ig.permalink(account, mediaId).catch(() => null)
      if (permalink) setDelivery(delivery.id, { permalink })
    }
  }

  async function sendDue(now) {
    const due = db.prepare(`SELECT d.*, MAX(p.scheduled_at, COALESCE(d.retried_at, 0)) AS due_at FROM deliveries d JOIN posts p ON p.id = d.post_id
      WHERE d.status = 'waiting' AND p.status = 'approved' AND p.scheduled_at <= ? ORDER BY p.scheduled_at`).all(now)
    for (const delivery of due) {
      // Claimed in one step, and only while still approved.
      const next = delivery.platform === 'tiktok' ? 'ready' : 'publishing'
      const { changes } = db.prepare(`UPDATE deliveries SET status = ?, error = '' WHERE id = ? AND status = 'waiting'
        AND EXISTS (SELECT 1 FROM posts WHERE id = post_id AND status = 'approved')`).run(next, delivery.id)
      if (!changes) continue
      if (delivery.platform === 'tiktok') {
        await notify('A TikTok post is ready. Tap to finish it.')
        continue
      }
      if (now - delivery.due_at > TOO_LATE) {
        setDelivery(delivery.id, { status: 'failed', error: 'The app was offline at the scheduled time, so this was held back.' })
      } else {
        await toInstagram(delivery)
      }
      const { status } = db.prepare('SELECT status FROM deliveries WHERE id = ?').get(delivery.id)
      if (status !== 'posted') await notify('An Instagram post needs your attention.')
    }
  }

  async function renewTokens(now) {
    for (const account of db.prepare('SELECT * FROM accounts WHERE refreshed_at < ?').all(now - 7 * DAY)) {
      try {
        const fresh = await ig.refresh(account.token)
        db.prepare('UPDATE accounts SET token = ?, refreshed_at = ?, expires_at = ? WHERE brand = ? AND token = ?')
          .run(fresh.token, now, now + fresh.expiresIn * 1000, account.brand, account.token)
      } catch (err) {
        console.warn('Instagram token renewal failed:', err.message)
        if (account.expires_at - now < 14 * DAY) await notify('The Instagram connection is about to expire. Reconnect it in Settings.')
      }
    }
  }

  async function daily(now) {
    const timeZone = getSetting(db, 'timezone')
    if (!timeZone) return
    const today = localDay(timeZone, now)
    if (today.hour < 8 || getSetting(db, 'last_daily') === today.key) return
    setSetting(db, 'last_daily', today.key)
    await renewTokens(now)
    if (config.hasClaude && getSetting(db, 'autofill') !== 'off') {
      const made = await fill(db, config)
      if (made) await notify(`${made} new ${made === 1 ? 'post is' : 'posts are'} ready for you to approve.`)
    }
  }

  let running = false
  async function tick(now = Date.now()) {
    if (running) return
    running = true
    try {
      await sendDue(now)
      await daily(now)
    } catch (err) {
      console.error('Scheduler error:', err)
    } finally {
      running = false
    }
  }

  return { tick, start: () => setInterval(tick, 30_000) }
}
