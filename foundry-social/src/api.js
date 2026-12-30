export async function api(method, path, body, headers = {}) {
  const raw = body instanceof Blob
  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body && !raw && { 'Content-Type': 'application/json' }), ...headers },
      body: raw ? body : body && JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the app. Check your connection.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status })
  return data
}

// A still from the video, so Claude and the preview have something to look at.
export function stillFrom(file) {
  return new Promise(resolve => {
    const video = document.createElement('video')
    const url = URL.createObjectURL(file)
    const finish = blob => { clearTimeout(timer); URL.revokeObjectURL(url); resolve(blob) }
    const timer = setTimeout(() => finish(null), 15_000)
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.onloadeddata = () => { video.currentTime = Math.min(1.5, (video.duration || 2) / 3) }
    video.onseeked = () => {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d').drawImage(video, 0, 0)
      canvas.toBlob(finish, 'image/jpeg', 0.85)
    }
    video.onerror = () => finish(null)
    video.src = url
  })
}

export const fullText = (caption, hashtags) => [caption.trim(), hashtags.map(t => `#${t}`).join(' ')].filter(Boolean).join('\n\n')
export const splitTags = text => text.split(/[\s,#]+/).filter(Boolean)

const pad = n => String(n).padStart(2, '0')
export function toInput(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const when = ms => new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
