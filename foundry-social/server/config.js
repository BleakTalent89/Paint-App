import 'dotenv/config'
import { resolve } from 'node:path'

export function loadConfig(env = process.env) {
  const password = env.APP_PASSWORD || ''
  if (password.length < 12) {
    throw new Error('Set APP_PASSWORD to at least 12 characters in .env before starting.')
  }
  return {
    password,
    port: Number(env.PORT) || 4000,
    publicUrl: (env.PUBLIC_URL || 'http://localhost:4000').replace(/\/+$/, ''),
    dataDir: resolve(env.DATA_DIR || './data'),
    ntfyUrl: env.NTFY_URL || '',
    hasClaude: Boolean(env.ANTHROPIC_API_KEY),
    igBase: env.IG_API_BASE || 'https://graph.instagram.com',
    igVersion: env.IG_API_VERSION || 'v25.0',
  }
}
