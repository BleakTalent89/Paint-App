import { createHmac, timingSafeEqual } from 'node:crypto'

// Short-lived signed links, so Instagram can download one file without the rest of the app being public.
const sign = (secret, value) => createHmac('sha256', secret).update(value).digest('hex')

export function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

export function mediaUrl(config, secret, assetId, index, ext, now = Date.now()) {
  const expires = now + 2 * 3_600_000
  return `${config.publicUrl}/public/${expires}/${sign(secret, `media:${assetId}:${index}:${expires}`)}/${assetId}/${index}.${ext}`
}

export const validMediaUrl = (secret, { expires, signature, assetId, index }, now = Date.now()) =>
  Number(expires) > now && same(signature, sign(secret, `media:${assetId}:${index}:${expires}`))

export const sessionToken = (secret, password, expires) => `${expires}.${sign(secret, `session:${password}:${expires}`)}`

export function validSession(secret, password, token, now = Date.now()) {
  const expires = Number(String(token || '').split('.')[0])
  return expires > now && same(token, sessionToken(secret, password, expires))
}
