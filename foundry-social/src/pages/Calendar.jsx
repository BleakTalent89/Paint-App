import { ExternalLink } from 'lucide-react'
import { api, when } from '../api'
import { Empty, GOAL, Page, Thumb, useAction, useApp } from '../ui'

const STATUS = {
  waiting: ['Scheduled', 'text-slate-300'], publishing: ['Posting now', 'text-purple-300'], posted: ['Posted', 'text-emerald-300'],
  failed: ["Didn't post", 'text-amber-300'], unsure: ['Needs a check', 'text-amber-300'], ready: ['Ready for you', 'text-purple-300'], skipped: ['Skipped', 'text-slate-500'],
}
const NAME = { instagram: 'Instagram', tiktok: 'TikTok' }

export default function Calendar() {
  const { state } = useApp()
  const approved = state.posts.filter(p => p.status === 'approved')
  const finished = p => p.deliveries.every(d => ['posted', 'skipped'].includes(d.status))
  const upcoming = approved.filter(p => !finished(p))
  const past = approved.filter(finished).reverse()
  return (
    <Page title="Calendar" hint="Everything you've approved.">
      {!approved.length && <Empty title="Nothing scheduled yet"><p>Posts show up here once you approve them.</p></Empty>}
      {upcoming.length > 0 && <List title="Coming up" posts={upcoming} />}
      {past.length > 0 && <List title="Done" posts={past} />}
    </Page>
  )
}

const List = ({ title, posts }) => (
  <section className="mb-8">
    <h2 className="mb-3 text-sm font-semibold text-slate-300">{title}</h2>
    <ul className="card divide-y divide-white/10">{posts.map(p => <Row key={p.id} post={p} />)}</ul>
  </section>
)

function Row({ post }) {
  const [busy, run] = useAction()
  const movable = post.deliveries.every(d => ['waiting', 'failed', 'ready'].includes(d.status)) && post.deliveries.some(d => d.status === 'waiting')
  return (
    <li className="flex gap-3 p-4">
      <Thumb asset={post.asset} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-100">{when(post.scheduled_at)} <span className="font-normal text-slate-400">· {GOAL[post.goal]}</span></p>
        <p className="mt-0.5 truncate text-sm text-slate-400">{post.caption}</p>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {post.deliveries.map(d => {
            const label = <span className={STATUS[d.status][1]}>{NAME[d.platform]}: {STATUS[d.status][0]}</span>
            return d.permalink
              ? <a key={d.id} href={d.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">{label}<ExternalLink className="h-3.5 w-3.5" /></a>
              : <span key={d.id}>{label}</span>
          })}
        </div>
      </div>
      {movable && (
        <button className="btn-soft flex-none self-center px-3" disabled={!!busy}
          onClick={() => run('pull', () => api('POST', `/posts/${post.id}/save`, { version: post.version }), 'Moved back to Approve.')}>Change</button>
      )}
    </li>
  )
}
