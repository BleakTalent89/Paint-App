import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setup } from './helpers.js'

const good = {
  options: [{ angle: 'The object', caption: 'Carved in shadow.' }, { angle: 'The making', caption: 'Forty hours in.' }, { angle: 'On the table', caption: 'Ready to stand its ground.' }],
  recommended: 2, reason: 'It gets people looking.', hashtags: ['#miniatures', 'resin printing', 'a', 'b', 'c', 'd', 'e'],
}

test('captions: the request is well formed, one broken rule gets one rewrite, a refusal is reported', async t => {
  const replies = [
    { body: { ...good, options: [{ angle: 'x', caption: 'Perfect for Warhammer.' }, ...good.options.slice(1)] } },
    { body: good },
    { body: {}, stop: 'refusal' },
  ]
  const seen = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    seen.push({ url: req.url, beta: req.headers['anthropic-beta'], body: JSON.parse(raw) })
    const reply = replies[seen.length - 1]
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: reply.stop || 'end_turn', stop_sequence: null,
      content: reply.stop ? [] : [{ type: 'text', text: JSON.stringify(reply.body) }], usage: { input_tokens: 1, output_tokens: 1 },
    }))
  }).listen(0)
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${server.address().port}`
  process.env.ANTHROPIC_API_KEY = 'test-key'

  const s = await setup(t, { hasClaude: true }); await s.login()
  await s.api('POST', '/api/products', { brand: 'obsidian', name: 'Test Pack', available: false, notes: 'Twelve parts' })
  const productId = (await s.state()).products[0].id
  const assetId = await s.upload([await s.picture()], { productId, note: 'First print' })
  const made = await s.api('POST', '/api/posts', { assetId })
  assert.equal(made.status, 200, JSON.stringify(made.body))

  const [first, second] = seen.map(r => r.body)
  assert.equal(first.model, 'claude-opus-5-6')
  assert.equal(first.output_config.format.type, 'json_schema')
  assert.equal(first.messages[0].content[0].source.media_type, 'image/jpeg')
  const brief = first.messages[0].content.at(-1).text
  assert.match(brief, /NOT available yet/)
  assert.match(brief, /First print/)
  assert.match(second.messages[0].content.at(-1).text, /trademark: warhammer/)

  const post = (await s.state()).posts[0]
  assert.equal(post.caption, 'Ready to stand its ground.')
  assert.deepEqual(post.hashtags, ['miniatures', 'resinprinting', 'a', 'b', 'c'])
  assert.equal(post.status, 'review')

  const refused = await s.api('POST', `/api/posts/${post.id}/rewrite`, { feedback: 'shorter' })
  assert.equal(refused.status, 502)
  assert.equal((await s.state()).posts[0].caption, 'Ready to stand its ground.')
})
