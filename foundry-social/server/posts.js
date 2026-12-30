import { getAsset, getBrand, getPost, getProduct, getSetting, listAssets, tx } from './db.js'
import { UserError } from './media.js'
import { checkPost, cleanHashtags, isBlocked } from './rules.js'
import { upcomingSlots } from './time.js'
import { writeDraft } from './drafts.js'

export const PLATFORMS = ['instagram', 'tiktok']
export const GOALS = ['awareness', 'product', 'sales']
const DAY = 86_400_000

export const deliveriesFor = (db, postId) => db.prepare('SELECT * FROM deliveries WHERE post_id = ? ORDER BY platform').all(postId)

function openSlots(db, brand, days, now = Date.now()) {
  const slots = db.prepare('SELECT * FROM slots WHERE brand = ?').all(brand)
  const taken = new Set(db.prepare("SELECT scheduled_at FROM posts WHERE brand = ? AND status != 'rejected'").all(brand).map(p => p.scheduled_at))
  return upcomingSlots(slots, getSetting(db, 'timezone') || 'UTC', now, days).filter(s => !taken.has(s.at))
}

// A sales post needs something that can actually be bought.
function fitGoal(goal, product) {
  if (!product) return 'awareness'
  return goal === 'sales' && !product.available ? 'product' : goal
}

export async function createPost(db, config, { assetId, goal, slot }, write = writeDraft) {
  const asset = getAsset(db, assetId)
  if (!asset?.ready) throw new UserError('That upload was not found.', 404)
  const product = getProduct(db, asset.product_id)
  const target = slot || openSlots(db, asset.brand, 28)[0] || { at: Math.ceil((Date.now() + DAY) / 3_600_000) * 3_600_000, goal: 'awareness' }
  const chosenGoal = GOALS.includes(goal) ? goal : fitGoal(target.goal, product)

  let draft = { options: [], recommended: 0, reason: '', hashtags: [] }
  if (config.hasClaude) draft = await write(config, { brand: getBrand(db, asset.brand), product, asset, goal: chosenGoal })

  return tx(db, () => {
    const { lastInsertRowid: id } = db.prepare(`INSERT INTO posts
      (brand, asset_id, goal, options, recommended, reason, caption, hashtags, scheduled_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      asset.brand, asset.id, chosenGoal, JSON.stringify(draft.options), draft.recommended, draft.reason,
      draft.options[draft.recommended]?.text || '', JSON.stringify(draft.hashtags), target.at, Date.now())
    for (const p of PLATFORMS) db.prepare('INSERT INTO deliveries (post_id, platform) VALUES (?, ?)').run(id, p)
    return Number(id)
  })
}

export function assertEditable(db, post) {
  if (!post || post.status === 'rejected') throw new UserError('That post was not found.', 404)
  if (deliveriesFor(db, post.id).some(d => ['publishing', 'posted', 'unsure'].includes(d.status))) {
    throw new UserError('That post has already started going out, so it can no longer be changed.', 409)
  }
}

// Saves what is on screen. Any change sends the post back to "needs approval" unless this call is the approval.
export function savePost(db, id, input, { approve = false } = {}) {
  return tx(db, () => {
    const post = getPost(db, id)
    assertEditable(db, post)
    if (input.version !== post.version) throw new UserError('This post changed since you opened it. Look it over again.', 409)

    const caption = String(input.caption ?? post.caption).replace(/\r\n/g, '\n').trim()
    const hashtags = cleanHashtags(input.hashtags ?? post.hashtags)
    const at = approve && input.postNow === true ? Date.now() : Number(input.scheduledAt ?? post.scheduled_at)
    const current = deliveriesFor(db, id).map(d => d.platform)
    const platforms = Array.isArray(input.platforms) ? PLATFORMS.filter(p => input.platforms.includes(p)) : current
    if (!Number.isFinite(at)) throw new UserError('Pick a date and time.')

    if (approve) {
      if (!platforms.length) throw new UserError('Pick at least one place to post.')
      if (at < Date.now() - 120_000) throw new UserError('That time has passed. Pick a later one.')
      const product = getProduct(db, getAsset(db, post.asset_id).product_id)
      const checks = checkPost({ caption, hashtags, product })
      if (isBlocked(checks)) throw new UserError(checks.find(c => c.level === 'block').message)
    }
    db.prepare(`UPDATE posts SET caption = ?, hashtags = ?, scheduled_at = ?, status = ?, approved_at = ?, version = version + 1 WHERE id = ?`)
      .run(caption, JSON.stringify(hashtags), at, approve ? 'approved' : 'review', approve ? Date.now() : null, id)
    db.prepare('DELETE FROM deliveries WHERE post_id = ?').run(id)
    for (const p of platforms) db.prepare('INSERT INTO deliveries (post_id, platform) VALUES (?, ?)').run(id, p)
    return getPost(db, id)
  })
}

export async function rewritePost(db, config, id, feedback, write = writeDraft) {
  const post = getPost(db, id)
  assertEditable(db, post)
  const asset = getAsset(db, post.asset_id)
  const draft = await write(config, {
    brand: getBrand(db, post.brand), product: getProduct(db, asset.product_id), asset, goal: post.goal,
    feedback: String(feedback || '').slice(0, 1000), previous: post.options,
  })
  tx(db, () => {
    const latest = getPost(db, id)
    assertEditable(db, latest)
    if (latest.version !== post.version) throw new UserError('This post changed while it was being rewritten. Try again.', 409)
    db.prepare(`UPDATE posts SET options = ?, recommended = ?, reason = ?, caption = ?, hashtags = ?, status = 'review', approved_at = NULL,
      version = version + 1 WHERE id = ?`).run(JSON.stringify(draft.options), draft.recommended, draft.reason,
      draft.options[draft.recommended].text, JSON.stringify(draft.hashtags), id)
  })
}

// Fills the empty slots in the next week from uploads that have not been used, oldest first.
let filling = false
export async function fillWeek(db, config, write = writeDraft) {
  if (filling) throw new UserError('Already writing posts. Give it a minute.', 409)
  filling = true
  try {
    let made = 0
    for (const { id: brand } of db.prepare('SELECT id FROM brands').all()) {
      const used = new Set(db.prepare('SELECT asset_id FROM posts').all().map(p => p.asset_id))
      const unused = listAssets(db).filter(a => a.brand === brand && !a.archived && !used.has(a.id)).reverse()
      for (const slot of openSlots(db, brand, 7)) {
        const asset = unused.shift()
        if (!asset) break
        await createPost(db, config, { assetId: asset.id, slot }, write)
        made++
      }
    }
    return made
  } finally {
    filling = false
  }
}
