// Checks run on every caption, whoever wrote it. "block" stops approval, "warn" only points something out.

export const MAX_HASHTAGS = 5 // Instagram's limit since December 2025
export const MAX_CAPTION = 2200

const TRADEMARKS = [
  'games workshop', 'warhammer', 'warhammer 40k', '40k', '40,000', 'age of sigmar', 'citadel', 'forge world',
  'space marine', 'space marines', 'astartes', 'primaris', 'adeptus', 'adepta sororitas', 'sisters of battle',
  'imperial guard', 'astra militarum', 'tyranid', 'tyranids', 'necron', 'necrons', 'aeldari', 'eldar', 'drukhari',
  "t'au", 'tau empire', 'orks', 'grey knights', 'black templars', 'blood angels', 'dark angels', 'ultramarines',
  'space wolves', 'death guard', 'thousand sons', 'world eaters', "emperor's children", 'stormcast', 'skaven',
  'horus heresy', 'necromunda', 'kill team', 'bolter',
]
const normal = text => text.toLowerCase().replace(/[\u2018\u2019]/g, "'")
const squash = text => normal(text).replace(/[^a-z0-9]/g, '')
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function trademarksIn(caption, hashtags) {
  const text = normal(caption)
  const tags = [...hashtags, ...(caption.match(/#[\p{L}\p{N}_]+/gu) || [])].map(squash)
  return TRADEMARKS.filter(mark =>
    new RegExp(`(?<![a-z0-9])${escape(mark)}(?![a-z0-9])`).test(text) ||
    tags.some(tag => (squash(mark).length > 5 ? tag.includes(squash(mark)) : tag === squash(mark) || tag.includes('40k') && mark === '40k')))
}

const PRICE = /[$£€]\s?\d|\b\d+\s?(%|percent)\s?off\b|\bhalf price\b/i
const DATE = /\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\b(tomorrow|tonight|next week|this week|this weekend)\b/i
const BUY = /\b(available now|out now|in stock|buy now|shop now|order now|order yours|get yours|grab yours|on sale)\b/i

export function fullText(caption, hashtags) {
  return [caption.trim(), hashtags.map(t => `#${t}`).join(' ')].filter(Boolean).join('\n\n')
}

export function cleanHashtags(tags) {
  const seen = new Set()
  return (Array.isArray(tags) ? tags : [])
    .map(t => String(t).replace(/[^\p{L}\p{N}_]/gu, ''))
    .filter(t => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
}

export function checkPost({ caption, hashtags, product }) {
  const found = []
  const block = message => found.push({ level: 'block', message })
  const warn = message => found.push({ level: 'warn', message })

  if (!caption.trim()) block('The caption is empty.')
  const marks = trademarksIn(caption, hashtags)
  if (marks.length) block(`Uses someone else's trademark: ${marks.join(', ')}.`)
  const length = fullText(caption, hashtags).length
  if (length > MAX_CAPTION) block(`Too long: ${length} characters. Instagram allows ${MAX_CAPTION}.`)
  const tagCount = hashtags.length + (caption.match(/#[\p{L}\p{N}_]+/gu) || []).length
  if (tagCount > MAX_HASHTAGS) block(`Has ${tagCount} hashtags. Instagram allows ${MAX_HASHTAGS}.`)

  if (PRICE.test(caption) && !product?.offer) warn('Mentions a price or discount that is not saved on a product.')
  if (DATE.test(caption)) warn('Mentions a date. Check that it is right.')
  if (BUY.test(caption) && !product?.available) warn('Sounds like it is on sale now, but no available product is attached.')
  return found
}

export const isBlocked = checks => checks.some(c => c.level === 'block')
