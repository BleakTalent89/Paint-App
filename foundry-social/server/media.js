import { createWriteStream, existsSync } from 'node:fs'
import { open, rename, rm, readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'

const MAX_BYTES = 300 * 1024 * 1024
const IMAGES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
// The feed shapes Instagram accepts: 4:5 tall to 1.91:1 wide.
const TALLEST = 4 / 5
const WIDEST = 1.91

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export const mediaPath = (dataDir, name) => join(dataDir, 'media', name)

async function sniff(path) {
  const handle = await open(path)
  const head = Buffer.alloc(12)
  await handle.read(head, 0, 12, 0)
  await handle.close()
  const box = head.toString('latin1', 4, 8)
  const brand = head.toString('latin1', 8, 12)
  if (box === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)/.test(brand)) return 'heic'
  if (box === 'ftyp') return brand === 'qt  ' ? 'mov' : 'mp4'
  return 'image'
}

export async function saveUpload(dataDir, stream) {
  const base = randomBytes(12).toString('hex')
  const temp = mediaPath(dataDir, `${base}.part`)
  let size = 0
  const limit = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length
      done(size > MAX_BYTES ? new UserError('That file is over 300 MB.', 413) : null, chunk)
    },
  })
  try {
    await pipeline(stream, limit, createWriteStream(temp, { mode: 0o600 }))
    if (!size) throw new UserError('That file is empty.')
    const kind = await sniff(temp)
    if (kind === 'heic') throw new UserError('That is an iPhone HEIC photo. Export it as JPEG and upload it again.')

    let file
    if (kind === 'image') {
      const meta = await sharp(temp).metadata().catch(() => ({}))
      if (!IMAGES[meta.format]) throw new UserError('Use a JPEG, PNG or WebP image, or an MP4 or MOV video.')
      file = { name: `${base}.${meta.format}`, kind: 'image', mime: IMAGES[meta.format] }
    } else {
      file = { name: `${base}.${kind}`, kind: 'video', mime: kind === 'mov' ? 'video/quicktime' : 'video/mp4' }
    }
    await rename(temp, mediaPath(dataDir, file.name))
    return file
  } catch (err) {
    await rm(temp, { force: true })
    throw err
  }
}

export async function savePoster(dataDir, buffer) {
  const name = `${randomBytes(12).toString('hex')}.jpeg`
  await sharp(buffer).rotate().resize({ width: 1440, height: 1440, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 }).toFile(mediaPath(dataDir, name))
    .catch(() => { throw new UserError('Could not read a still from that video.') })
  return name
}

async function shapeOf(path) {
  const meta = await sharp(path).metadata()
  const turned = (meta.orientation || 1) >= 5
  const width = turned ? meta.height : meta.width
  const height = turned ? meta.width : meta.height
  return { width, height, ratio: width / height }
}

async function cornerColour(path) {
  const { data, info } = await sharp(path).rotate().flatten({ background: '#ffffff' })
    .resize(24, 24, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (x, y) => [0, 1, 2].map(c => data[(y * info.width + x) * info.channels + c])
  const corners = [at(0, 0), at(23, 0), at(0, 23), at(23, 23)]
  const [r, g, b] = [0, 1, 2].map(c => Math.round(corners.reduce((sum, p) => sum + p[c], 0) / 4))
  return { r, g, b }
}

// The exact JPEG Instagram will receive. Nothing is cropped: odd shapes are padded to match their own background.
export async function renderForInstagram(dataDir, asset, index) {
  const file = asset.files[index]
  const out = join(dataDir, 'renders', `${file.name}-${asset.id}-${index}.jpg`)
  if (existsSync(out)) return out

  const path = mediaPath(dataDir, file.name)
  const shape = await shapeOf(path)
  const lead = asset.files[0].kind === 'image' ? await shapeOf(mediaPath(dataDir, asset.files[0].name)) : { ratio: 1 }
  const ratio = Math.min(WIDEST, Math.max(TALLEST, lead.ratio))
  const width = Math.min(1440, Math.max(320, Math.ceil(Math.max(shape.width, shape.height * ratio))))
  const height = Math.round(width / ratio)
  const temp = `${out}.${randomBytes(4).toString('hex')}`
  await sharp(path).rotate().flatten({ background: '#ffffff' })
    .resize(width, height, { fit: 'contain', background: await cornerColour(path) })
    .toColourspace('srgb').jpeg({ quality: 90, mozjpeg: true }).toFile(temp)
  await rename(temp, out)
  return out
}

// Small stills for Claude to look at.
export async function stillsForClaude(dataDir, asset, max = 4) {
  const names = asset.files.map(f => (f.kind === 'video' ? f.poster : f.name)).filter(Boolean).slice(0, max)
  return Promise.all(names.map(async name =>
    (await sharp(await readFile(mediaPath(dataDir, name))).rotate().flatten({ background: '#ffffff' })
      .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer())
      .toString('base64')))
}
