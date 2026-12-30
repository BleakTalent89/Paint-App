import { createContext, useContext, useRef, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, Film, OctagonX } from 'lucide-react'

export const App = createContext(null)
export const useApp = () => useContext(App)

export const GOAL = { awareness: 'Awareness', product: 'Product', sales: 'Sales' }
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// Runs an action, shows its error, and blocks double taps while it is going.
export function useAction() {
  const { refresh, say } = useApp()
  const [busy, setBusy] = useState('')
  const going = useRef(false)
  const run = async (name, fn, done) => {
    if (going.current) return false
    going.current = true
    setBusy(name)
    try {
      const result = await fn()
      await refresh()
      if (done) say(typeof done === 'function' ? done(result) : done)
      return true
    } catch (err) {
      say(err.message, 'bad')
      if (err.status === 409) await refresh()
      return false
    } finally {
      going.current = false
      setBusy('')
    }
  }
  return [busy, run]
}

export function Media({ asset, className = '' }) {
  const [at, setAt] = useState(0)
  const file = asset.files[at]
  const many = asset.files.length > 1
  const step = by => setAt((at + by + asset.files.length) % asset.files.length)
  return (
    <div className={`relative overflow-hidden bg-black ${className}`}>
      {file.kind === 'video'
        ? <video key={file.name} controls playsInline preload="metadata" className="h-full w-full object-contain"
            poster={file.poster && `/api/assets/${asset.id}/view/${at}`} src={`/api/assets/${asset.id}/view/${at}?original=1`} />
        : <img src={`/api/assets/${asset.id}/view/${at}`} alt={asset.note || 'Post picture'} className="h-full w-full object-contain" />}
      {many && (
        <>
          <button onClick={() => step(-1)} aria-label="Previous picture" className="absolute left-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/60"><ChevronLeft className="h-5 w-5" /></button>
          <button onClick={() => step(1)} aria-label="Next picture" className="absolute right-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/60"><ChevronRight className="h-5 w-5" /></button>
          <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2 py-0.5 text-xs">{at + 1} of {asset.files.length}</span>
        </>
      )}
    </div>
  )
}

export function Thumb({ asset, className = 'h-16 w-16' }) {
  const file = asset.files[0]
  const picture = file.kind === 'image' || file.poster
  return (
    <div className={`relative grid flex-none place-items-center overflow-hidden rounded-lg bg-raised ${className}`}>
      {picture && <img src={`/api/assets/${asset.id}/view/0`} alt={asset.note || ''} loading="lazy" className="h-full w-full object-cover" />}
      {file.kind === 'video' && <Film className="absolute bottom-1 right-1 h-4 w-4 text-white drop-shadow" aria-label="Video" />}
      {asset.files.length > 1 && <span className="absolute right-1 top-1 rounded bg-black/70 px-1 text-xs">{asset.files.length}</span>}
    </div>
  )
}

export function Checks({ checks }) {
  if (!checks.length) return null
  return (
    <ul className="space-y-1.5">
      {checks.map(c => (
        <li key={c.message} className={`flex gap-2 text-sm ${c.level === 'block' ? 'text-red-300' : 'text-amber-300'}`}>
          {c.level === 'block' ? <OctagonX className="mt-0.5 h-4 w-4 flex-none" aria-label="Must fix" /> : <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-label="Check" />}
          <span>{c.message}</span>
        </li>
      ))}
    </ul>
  )
}

export const Page = ({ title, hint, action, children }) => (
  <div className="mx-auto max-w-2xl px-4 pb-28 pt-6 sm:pb-12">
    <div className="mb-5 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold text-white">{title}</h1>
        {hint && <p className="mt-1 text-sm text-slate-400">{hint}</p>}
      </div>
      {action}
    </div>
    {children}
  </div>
)

export const Empty = ({ title, children }) => (
  <div className="card px-5 py-10 text-center">
    <p className="font-semibold text-slate-100">{title}</p>
    <div className="mx-auto mt-1 max-w-sm text-sm text-slate-400">{children}</div>
  </div>
)
