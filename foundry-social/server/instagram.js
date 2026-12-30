// Instagram's official publishing API (Instagram Login), used on your own professional account.

const wait = ms => new Promise(r => setTimeout(r, ms))

// "rejected" means Instagram clearly said no, so trying again cannot create a duplicate.
export class InstagramError extends Error {
  constructor(message, { rejected = false } = {}) {
    super(message)
    this.rejected = rejected
  }
}

export function instagram(config, { pollMs = 5000, maxPolls = 84 } = {}) {
  async function call(method, path, token, params = {}) {
    const url = new URL(`${config.igBase}/${config.igVersion}/${path}`)
    const options = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) }
    if (method === 'GET') Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
    else {
      options.headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify(params)
    }
    let res, body
    try {
      res = await fetch(url, options)
      body = await res.json()
    } catch {
      throw new InstagramError('No clear answer from Instagram.')
    }
    if (!res.ok || body.error) {
      const message = body.error?.error_user_msg || body.error?.message || `Instagram returned error ${res.status}.`
      throw new InstagramError(message, { rejected: res.status >= 400 && res.status < 500 })
    }
    return body
  }

  async function ready(id, token) {
    for (let i = 0; i < maxPolls; i++) {
      const { status_code: code, status } = await call('GET', id, token, { fields: 'status_code,status' })
      if (code === 'FINISHED') return
      if (code === 'ERROR' || code === 'EXPIRED') throw new InstagramError(`Instagram could not process the media. ${status || ''}`.trim())
      await wait(pollMs)
    }
    throw new InstagramError('Instagram took too long to process the media.')
  }

  return {
    async profile(token) {
      const me = await call('GET', 'me', token, { fields: 'user_id,username' })
      return { userId: String(me.user_id), username: me.username }
    },

    async refresh(token) {
      const url = new URL(`${config.igBase}/refresh_access_token`)
      url.search = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token })
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      const body = await res.json()
      if (!res.ok || !body.access_token) throw new InstagramError(body.error?.message || 'Could not renew the Instagram connection.')
      return { token: body.access_token, expiresIn: body.expires_in }
    },

    // Uploads everything but does not make it public. Safe to repeat.
    async prepare(account, { media, caption }) {
      const create = params => call('POST', `${account.ig_user_id}/media`, account.token, params).then(r => r.id)
      const source = m => (m.kind === 'video' ? { video_url: m.url } : { image_url: m.url })
      let id
      if (media.length === 1) {
        const [only] = media
        id = await create({ ...source(only), caption, ...(only.kind === 'video' && { media_type: 'REELS', share_to_feed: true }) })
      } else {
        const children = []
        for (const m of media) {
          const child = await create({ ...source(m), is_carousel_item: true, ...(m.kind === 'video' && { media_type: 'VIDEO' }) })
          await ready(child, account.token)
          children.push(child)
        }
        id = await create({ media_type: 'CAROUSEL', children: children.join(','), caption })
      }
      await ready(id, account.token)
      return id
    },

    // Makes it public.
    publish: (account, containerId) =>
      call('POST', `${account.ig_user_id}/media_publish`, account.token, { creation_id: containerId }).then(r => r.id),

    wasPublished: (account, containerId) =>
      call('GET', containerId, account.token, { fields: 'status_code' }).then(r => r.status_code === 'PUBLISHED'),

    permalink: (account, mediaId) =>
      call('GET', mediaId, account.token, { fields: 'permalink' }).then(r => r.permalink),
  }
}
