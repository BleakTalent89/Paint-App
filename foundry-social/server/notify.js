// Optional phone alerts. ntfy topics can be read by anyone who knows the name, so no captions or product names go in.
export function notifier(config) {
  return async message => {
    if (!config.ntfyUrl) return
    await fetch(config.ntfyUrl, {
      method: 'POST', body: message, headers: { Title: 'Foundry Social', Click: config.publicUrl }, signal: AbortSignal.timeout(10_000),
    }).catch(err => console.warn('Phone alert failed:', err.message))
  }
}
