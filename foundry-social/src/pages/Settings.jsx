import { useState } from 'react'
import { CheckCircle2, Circle, Copy, Plus, Trash2 } from 'lucide-react'
import { api } from '../api'
import { DAYS, GOAL, Page, useAction, useApp } from '../ui'

export default function Settings() {
  const { state, refresh } = useApp()
  const [busy, run] = useAction()
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const steps = [
    [state.setup.claude, 'Caption writing', 'Add ANTHROPIC_API_KEY where the app is hosted.'],
    [state.setup.online, 'App is online', 'Host it at an https address and set PUBLIC_URL. Instagram needs this.'],
    [state.brands.some(b => b.account), 'Instagram connected', 'Connect it below.'],
    [state.setup.alerts, 'Phone alerts (optional)', 'Set NTFY_URL to hear when something needs you.'],
  ]
  return (
    <Page title="Settings">
      <div className="space-y-6">
        <section className="card p-4 sm:p-5">
          <h2 className="mb-3 font-semibold text-white">Setup</h2>
          <ul className="space-y-3 text-sm">
            {steps.map(([done, name, how]) => (
              <li key={name} className="flex gap-3">
                {done ? <CheckCircle2 className="h-5 w-5 flex-none text-emerald-400" aria-label="Done" /> : <Circle className="h-5 w-5 flex-none text-slate-500" aria-label="Not done" />}
                <span><span className="text-slate-100">{name}</span>{!done && <span className="block text-slate-400">{how}</span>}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card space-y-3 p-4 sm:p-5">
          <h2 className="font-semibold text-white">Autopilot</h2>
          <label className="flex min-h-[44px] items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 flex-none accent-purple-500" checked={state.autofill} disabled={!!busy} onChange={e => run('auto', () => api('POST', '/settings', { autofill: e.target.checked }), 'Saved.')} />
            <span>Each morning, write posts for the next 7 days from unused uploads. They still wait for your approval.</span>
          </label>
          <p className="text-sm text-slate-400">Times use {state.timezone || 'UTC'}.
            {here !== state.timezone && <button className="ml-2 underline underline-offset-2" onClick={() => run('tz', () => api('POST', '/settings', { timezone: here }), 'Saved.')}>Use {here}</button>}</p>
        </section>

        {state.brands.map(b => <Brand key={b.id} brand={b} />)}
        <button className="btn-soft w-full" onClick={() => run('out', () => api('POST', '/logout'))}>Log out</button>
      </div>
    </Page>
  )
}

function Brand({ brand }) {
  const { state, say } = useApp()
  const [busy, run] = useAction()
  const [token, setToken] = useState('')
  const [about, setAbout] = useState(brand.about)
  const [link, setLink] = useState(brand.link)
  const saved = state.slots.filter(s => s.brand === brand.id)
  const [slots, setSlots] = useState(saved)
  const edit = (i, change) => setSlots(slots.map((s, n) => (n === i ? { ...s, ...change } : s)))
  const key = list => JSON.stringify(list.map(s => [s.weekday, s.time, s.goal]).sort())
  const tracked = platform => {
    const url = new URL(brand.link)
    url.searchParams.set('utm_source', platform)
    url.searchParams.set('utm_medium', 'social')
    url.searchParams.set('utm_campaign', 'bio')
    return url.toString()
  }

  return (
    <section className="card space-y-6 p-4 sm:p-5">
      <h2 className="font-semibold text-white">{brand.name}</h2>

      <div>
        <h3 className="label">Instagram</h3>
        {brand.account ? (
          <div className="flex items-center justify-between gap-3 text-sm">
            <p>Connected to <a className="font-semibold text-slate-100 underline underline-offset-2" href={`https://www.instagram.com/${brand.account.username}/`} target="_blank" rel="noreferrer">@{brand.account.username}</a></p>
            <button className="btn-soft px-3" disabled={!!busy} onClick={() => confirm(`Disconnect @${brand.account.username}? Scheduled posts will not go out.`) && run('off', () => api('DELETE', `/accounts/${brand.id}`), 'Disconnected.')}>Disconnect</button>
          </div>
        ) : (
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); run('connect', () => api('POST', `/accounts/${brand.id}`, { token }), r => `Connected to @${r.username}.`).then(ok => ok && setToken('')) }}>
            <input className="field" type="password" autoComplete="off" aria-label={`${brand.name} Instagram access token`} placeholder="Paste the access token" value={token} onChange={e => setToken(e.target.value)} />
            <button className="btn-main flex-none" disabled={!!busy || !token}>Connect</button>
          </form>
        )}
      </div>

      <form className="space-y-4" onSubmit={e => { e.preventDefault(); run('brand', () => api('POST', `/brands/${brand.id}`, { about, link }), 'Saved.') }}>
        <div>
          <label className="label" htmlFor={`about-${brand.id}`}>What Claude should know about the brand</label>
          <textarea id={`about-${brand.id}`} className="field" rows={4} value={about} onChange={e => setAbout(e.target.value)} placeholder="What you make, who buys it, how you like to sound" />
        </div>
        <div>
          <label className="label" htmlFor={`link-${brand.id}`}>Store link</label>
          <input id={`link-${brand.id}`} type="url" className="field" value={link} onChange={e => setLink(e.target.value)} placeholder="https://" />
        </div>
        {(about !== brand.about || link !== brand.link) && <button className="btn-main w-full" disabled={!!busy}>Save brand</button>}
      </form>

      {brand.link && (
        <div>
          <h3 className="label">Links for your bios</h3>
          <p className="mb-2 text-sm text-slate-400">These let your store reports show which sales came from each app.</p>
          <div className="flex flex-wrap gap-2">
            {[['instagram', 'Instagram'], ['tiktok', 'TikTok']].map(([id, name]) => (
              <button key={id} className="btn-soft flex-1" onClick={() => navigator.clipboard.writeText(tracked(id)).then(() => say(`${name} link copied.`), () => say(tracked(id)))}><Copy className="h-4 w-4" />{name} link</button>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 className="label">Weekly posting times</h3>
        <ul className="space-y-2">
          {slots.map((s, i) => (
            <li key={i} className="grid grid-cols-[1fr_1fr_44px] gap-2 rounded-xl border border-white/10 p-2 sm:grid-cols-[1fr_1fr_1fr_44px] sm:border-0 sm:p-0">
              <select className="field col-span-1" aria-label="Day" value={s.weekday} onChange={e => edit(i, { weekday: Number(e.target.value) })}>{DAYS.map((d, n) => <option key={d} value={n}>{d}</option>)}</select>
              <input className="field col-span-2 sm:col-span-1" type="time" aria-label="Time" value={s.time} onChange={e => edit(i, { time: e.target.value })} />
              <select className="field col-span-2 sm:col-span-1" aria-label="Goal" value={s.goal} onChange={e => edit(i, { goal: e.target.value })}>{Object.entries(GOAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button className="btn flex-none px-2 text-slate-400 hover:text-red-300" aria-label="Remove time" onClick={() => setSlots(slots.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2">
          <button className="btn-soft flex-1" onClick={() => setSlots([...slots, { weekday: 1, time: '18:00', goal: 'awareness' }])}><Plus className="h-4 w-4" />Add a time</button>
          {key(slots) !== key(saved) && <button className="btn-main flex-1" disabled={!!busy} onClick={() => run('slots', () => api('POST', '/slots', { brand: brand.id, slots }), 'Schedule saved.')}>Save times</button>}
        </div>
      </div>
    </section>
  )
}
