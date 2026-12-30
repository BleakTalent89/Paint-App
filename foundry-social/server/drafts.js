import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { UserError, stillsForClaude } from './media.js'
import { checkPost, cleanHashtags, isBlocked, MAX_HASHTAGS } from './rules.js'

const Draft = z.object({
  options: z.array(z.object({ angle: z.string(), caption: z.string() })),
  recommended: z.number().int(),
  reason: z.string(),
  hashtags: z.array(z.string()),
})

const GOALS = {
  awareness: 'Brand awareness. Make people stop, remember the brand and follow it. Show the craft or the character of the piece. No selling.',
  product: 'Product interest. Make this one product desirable: what it is, what makes it different, what someone would do with it. End with one light next step.',
  sales: 'Sales. Give a clear reason to buy and one direct call to action. Links in captions are not clickable, so send people to the link in bio.',
}

const SYSTEM = `You write Instagram and TikTok captions for a small maker's business. The owner reads your three options on a phone and approves one, so each must be ready to post as it stands.

Write three captions that take different angles, for example the object itself, how it was made, and the life it has after someone owns it. Put the hook in the first line, because the rest is hidden until people tap. Keep each to a few short lines. Sound like a person who made the thing: plain, specific and confident. Describe only what is visible in the pictures or stated in the facts you are given.

Facts you must not invent, because a wrong one costs the business real money or trust:
- Prices, discounts, dates, stock levels, sizes, materials and reviews. Use them only if they are in the facts.
- Availability. If the product is not available yet, never write as if it can be bought now. Invite people to follow for the release instead.
- Other companies' trademarks. Never use Games Workshop names, factions or game titles, in captions or hashtags, even if the picture resembles them. For miniatures, say "28mm to 32mm heroic scale" when compatibility matters.

Return up to ${MAX_HASHTAGS} hashtags without the # sign, specific to the piece and its buyers, and keep hashtags out of the captions. "recommended" is the position of your best option, counting from 0. "reason" is one short sentence on why it suits the goal. "angle" is two to four words.`

function brief({ brand, product, asset, goal, feedback, previous }) {
  const facts = [
    `Brand: ${brand.name}`,
    brand.about && `About the brand: ${brand.about}`,
    `Goal of this post: ${GOALS[goal]}`,
    asset.files.length > 1 && `Format: ${asset.files.length} pictures in one swipeable post.`,
    asset.files[0].kind === 'video' && (asset.files[0].poster ? 'Format: a video. You are seeing a still from it.' : 'Format: a video you cannot see. Rely only on what the owner says it shows.'),
    asset.note && `What the owner says this shows: ${asset.note}`,
  ]
  if (product) {
    facts.push(
      `Product: ${product.name}`,
      `Availability: ${product.available ? 'available to buy now' : 'NOT available yet'}`,
      product.offer && `Confirmed price or offer: ${product.offer}`,
      product.notes && `Product details: ${product.notes}`,
    )
  } else {
    facts.push('Product: none attached. Do not name a product or suggest something specific is for sale.')
  }
  if (previous?.length) facts.push(`Captions already tried:\n${previous.map(o => `- ${o.text}`).join('\n')}`)
  if (feedback) facts.push(`What the owner wants changed: ${feedback}`)
  return facts.filter(Boolean).join('\n')
}

let client
async function ask(messages) {
  client ??= new Anthropic()
  let response
  try {
    response = await client.beta.messages.parse({
      model: 'claude-opus-5-6',
      max_tokens: 16000,
      system: SYSTEM,
      messages,
      output_config: { effort: 'medium', format: betaZodOutputFormat(Draft) },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    })
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new UserError('The Claude API key was not accepted. Check ANTHROPIC_API_KEY.', 502)
    if (err instanceof Anthropic.RateLimitError) throw new UserError('Claude is rate limited right now. Try again in a minute.', 502)
    if (err instanceof Anthropic.APIConnectionError) throw new UserError('Could not reach Claude. Try again.', 502)
    if (err instanceof Anthropic.APIError) throw new UserError(`Claude returned an error: ${err.message}`, 502)
    throw new UserError('Claude sent back something unreadable. Try again.', 502)
  }
  if (response.stop_reason !== 'end_turn' || !response.parsed_output) {
    throw new UserError('Claude did not finish the captions. Try again.', 502)
  }
  return response.parsed_output
}

function tidy(draft) {
  const options = draft.options.filter(o => o.caption.trim()).slice(0, 3)
    .map(o => ({ angle: o.angle.trim(), text: o.caption.trim() }))
  if (!options.length) throw new UserError('Claude sent back no captions. Try again.', 502)
  const recommended = draft.recommended >= 0 && draft.recommended < options.length ? draft.recommended : 0
  return { options, recommended, reason: draft.reason.trim(), hashtags: cleanHashtags(draft.hashtags).slice(0, MAX_HASHTAGS) }
}

export async function writeDraft(config, context) {
  if (!config.hasClaude) throw new UserError('Caption writing is not set up yet. Add ANTHROPIC_API_KEY, or write this one yourself.')
  const stills = await stillsForClaude(config.dataDir, context.asset)
  const send = extra => ask([{
    role: 'user',
    content: [
      ...stills.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
      { type: 'text', text: brief({ ...context, ...extra }) },
    ],
  }]).then(tidy)

  const draft = await send({})
  const problems = draft.options.flatMap(o => checkPost({ caption: o.text, hashtags: draft.hashtags, product: context.product }))
  if (!isBlocked(problems)) return draft
  // One rewrite if a hard rule was broken. Anything still wrong is flagged on the approval screen.
  const list = [...new Set(problems.filter(p => p.level === 'block').map(p => p.message))].join(' ')
  return send({ previous: draft.options, feedback: [context.feedback, `Fix these problems: ${list}`].filter(Boolean).join('\n') })
}
