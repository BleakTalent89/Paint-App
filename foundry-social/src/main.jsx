import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CalendarDays, CheckSquare, Images, Settings as Gear } from 'lucide-react'
import { api } from './api'
import { App } from './ui'
import Approve from './pages/Approve'
import Calendar from './pages/Calendar'
import Library from './pages/Library'
import Settings from './pages/Settings'
import './index.css'

const PAGES = {
  approve: ['Approve', CheckSquare, Approve], calendar: ['Calendar', CalendarDays, Calendar],
  library: ['Library', Images, Library], settings: ['Settings', Gear, Settings],
}
const fromHash = () => (PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'approve')

function Root() {
  const [state, setState] = useState(null)
  const [locked, setLocked] = useState(false)
  const [problem, setProblem] = useState('')
  const [page, setPage] = useState(fromHash)
  const [toast, setToast] = useState(null)
  const timer = useRef()

  const refresh = useCallback(async () => {
    try {
      setState(await api('GET', '/state'))
      setLocked(false)
      setProblem('')
    } catch (err) {
      if (err.status === 401) { setLocked(true); setState(null) } else setProblem(err.message)
    }
  }, [])
  const say = useCallback((text, tone = 'good') => {
    clearTimeout(timer.current)
    setToast({ text, tone })
    timer.current = setTimeout(() => setToast(null), tone === 'bad' ? 7000 : 3500)
  }, [])

  useEffect(() => {
    refresh()
    const poll = setInterval(() => document.visibilityState === 'visible' && refresh(), 15_000)
    const move = () => { setPage(fromHash()); scrollTo(0, 0) }
    addEventListener('hashchange', move)
    return () => { clearInterval(poll); removeEventListener('hashchange', move) }
  }, [refresh])

  if (locked) return <Login done={refresh} />
  if (!state) return <p className="p-8 text-center text-slate-400" role="status">{problem || 'Loading…'}</p>

  const waiting = state.posts.filter(p => p.status === 'review' || (p.status === 'approved' && p.deliveries.some(d => ['ready', 'failed', 'unsure'].includes(d.status)))).length
  const Current = PAGES[page][2]
  return (
    <App.Provider value={{ state, refresh, say, go: p => { location.hash = p } }}>
      <header className="sticky top-0 z-20 border-b border-white/10 bg-ink/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-6 px-4">
          <span className="flex items-center gap-2 font-bold text-white"><img src="/icon.svg" alt="" className="h-7 w-7" />Foundry Social</span>
        </div>
      </header>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-card pb-[env(safe-area-inset-bottom)] sm:sticky sm:bottom-auto sm:top-14 sm:border-b sm:border-t-0">
        <div className="mx-auto flex max-w-2xl">
          {Object.entries(PAGES).map(([id, [label, Icon]]) => (
            <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined}
              className={`relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium sm:min-h-[48px] sm:flex-row sm:gap-2 sm:text-sm ${page === id ? 'text-purple-300' : 'text-slate-400 hover:text-slate-200'}`}>
              <Icon className="h-5 w-5" />{label}
              {id === 'approve' && waiting > 0 && <span className="absolute left-1/2 top-1.5 ml-2 min-w-[18px] rounded-full bg-purple-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white sm:static sm:ml-0">{waiting}<span className="sr-only"> waiting</span></span>}
            </a>
          ))}
        </div>
      </nav>
      <main><Current /></main>
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 sm:bottom-6">
        {(toast || problem) && <p className={`max-w-md rounded-xl border px-4 py-3 text-sm font-medium shadow-xl ${toast?.tone === 'good' ? 'border-emerald-400/40 bg-emerald-950 text-emerald-100' : 'border-red-400/40 bg-red-950 text-red-100'}`}>{toast?.text || problem}</p>}
      </div>
    </App.Provider>
  )
}

function Login({ done }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async e => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('POST', '/login', { password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      await done()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-white"><img src="/icon.svg" alt="" className="h-8 w-8" />Foundry Social</h1>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input id="password" type="password" className="field" autoComplete="current-password" autoFocus value={password} onChange={e => setPassword(e.target.value)} />
          {error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
        </div>
        <button className="btn-main w-full" disabled={busy || !password}>Log in</button>
      </form>
    </main>
  )
}

createRoot(document.getElementById('root')).render(<StrictMode><Root /></StrictMode>)
