import { useEffect, useState } from 'react'
import { Check, Copy, Download, ExternalLink, RefreshCw, Share2, Sparkles } from 'lucide-react'
import { api, fullText, splitTags, toInput, when } from '../api'
import { Checks, Empty, GOAL, Media, Page, Thumb, useAction, useApp } from '../ui'

export default function Approve() {
  const { state, go } = useApp()
  const [busy, run] = useAction()
  const review = state.posts.filter(p => p.status === 'review')
  const todo = state.posts.filter(p => p.status === 'approved')
    .flatMap(p => p.deliveries.filter(d => ['ready', 'failed', 'unsure'].includes(d.status)).map(d => ({ post: p, delivery: d })))
  const unused = state.assets.filter(a => !a.used).length

  const fill = () => run('fill', () => api('POST', '/fill-week'),
    r => (r.made ? `${r.made} new ${r.made === 1 ? 'post' : 'posts'} to look over.` : 'No open slots or unused uploads for the next 7 days.'))

  return (
    <Page title="Approve" hint={review.length ? `${review.length} waiting for your yes. Nothing posts without it.` : 'Nothing posts without your yes.'}
      action={state.setup.claude && unused > 0 && (
        <button className="btn-soft flex-none" onClick={fill} disabled={!!busy}><Sparkles className="h-4 w-4" />{busy === 'fill' ? 'Writing…' : 'Fill my week'}</button>
      )}>
      <div className="space-y-5">
        {todo.map(({ post, delivery }) => delivery.status === 'ready'
          ? <TikTok key={delivery.id} post={post} delivery={delivery} />
          : <Problem key={delivery.id} post={post} delivery={delivery} />)}
        {review.map(p => <Review key={`${p.id}-${p.version}`} post={p} />)}
        {!review.length && !todo.length && (
          <Empty title="You're all caught up">
            {unused
              ? <p>You have {unused} unused {unused === 1 ? 'upload' : 'uploads'}. {state.setup.claude ? 'Tap Fill my week to turn them into posts.' : 'Open one in your library to start a post.'}</p>
              : <p>Add photos, renders or video and the next posts get written from them.</p>}
            <button className="btn-main mt-4" onClick={() => go('library')}>Open library</button>
          </Empty>
        )}
      </div>
    </Page>
  )
}

function Review({ post }) {
  const { state } = useApp()
  const [busy, run] = useAction()
  const [caption, setCaption] = useState(post.caption)
  const [tags, setTags] = useState(post.hashtags.map(t => `#${t}`).join(' '))
  const [at, setAt] = useState(toInput(post.scheduled_at))
  const [platforms, setPlatforms] = useState(post.deliveries.map(d => d.platform))
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')

  const brand = state.brands.find(b => b.id === post.brand)
  const dirty = caption !== post.caption || splitTags(tags).join() !== post.hashtags.join() || at !== toInput(post.scheduled_at) || platforms.length !== post.deliveries.length
  const content = extra => ({ version: post.version, caption, hashtags: splitTags(tags), scheduledAt: at === toInput(post.scheduled_at) ? post.scheduled_at : new Date(at).getTime(), platforms, ...extra })
  const toggle = p => setPlatforms(platforms.includes(p) ? platforms.filter(x => x !== p) : [...platforms, p])
  const approve = now => run('approve', () => api('POST', `/posts/${post.id}/approve`, content(now && { postNow: true })),
    now ? 'Approved. Posting now.' : 'Approved and scheduled.')

  return (
    <article className="card overflow-hidden">
      <Media asset={post.asset} className="max-h-[70vh] w-full [&>img]:max-h-[70vh] [&>video]:max-h-[70vh]" />
      <div className="space-y-5 p-4 sm:p-5">
        <p className="text-sm text-slate-400">
          <span className="font-semibold text-slate-100">{brand.name}</span> · {GOAL[post.goal]}{post.product && ` · ${post.product.name}`}
        </p>

        {post.options.length > 0 && (
          <fieldset>
            <legend className="label">Pick a caption</legend>
            <div className="space-y-2">
              {post.options.map((o, i) => (
                <label key={i} className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${caption === o.text ? 'border-purple-400 bg-purple-500/10' : 'border-white/10 hover:bg-white/5'}`}>
                  <input type="radio" name={`option-${post.id}`} checked={caption === o.text} onChange={() => setCaption(o.text)} className="mt-1 h-4 w-4 flex-none accent-purple-500" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-100">{o.angle}{i === post.recommended && <span className="font-normal text-purple-300"> · Claude's pick</span>}</span>
                    <span className="mt-1 block whitespace-pre-line text-sm text-slate-300">{o.text}</span>
                  </span>
                </label>
              ))}
            </div>
            {post.reason && <p className="mt-2 text-sm text-slate-400">{post.reason}</p>}
          </fieldset>
        )}

        <div>
          <label className="label" htmlFor={`c-${post.id}`}>{post.options.length ? 'Final caption' : 'Caption'}</label>
          <textarea id={`c-${post.id}`} className="field min-h-[7rem]" rows={5} value={caption} onChange={e => setCaption(e.target.value)} />
          <label className="label mt-3" htmlFor={`h-${post.id}`}>Hashtags (up to 5)</label>
          <textarea id={`h-${post.id}`} className="field" rows={2} value={tags} onChange={e => setTags(e.target.value)} autoCapitalize="off" />
        </div>
        {!dirty && <Checks checks={post.checks} />}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor={`t-${post.id}`}>When</label>
            <input id={`t-${post.id}`} type="datetime-local" className="field" value={at} onChange={e => setAt(e.target.value)} />
          </div>
          <fieldset>
            <legend className="label">Where</legend>
            <div className="flex gap-2">
              {['instagram', 'tiktok'].map(p => (
                <label key={p} className={`btn flex-1 cursor-pointer border px-2 ${platforms.includes(p) ? 'border-purple-400 bg-purple-500/10 text-white' : 'border-white/15 text-slate-400'}`}>
                  <input type="checkbox" className="h-4 w-4 accent-purple-500" checked={platforms.includes(p)} onChange={() => toggle(p)} />{p === 'instagram' ? 'Instagram' : 'TikTok'}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="space-y-2">
          <button className="btn-main w-full text-base" onClick={() => approve(false)} disabled={!!busy || !at}><Check className="h-5 w-5" />{busy === 'approve' ? 'Approving…' : 'Approve'}</button>
          <div className="flex flex-wrap gap-2">
            {dirty && <button className="btn-soft flex-1" disabled={!!busy || !at} onClick={() => run('save', () => api('POST', `/posts/${post.id}/save`, content()), 'Saved. Still needs your approval.')}>Save for later</button>}
            {state.setup.claude && <button className="btn-soft flex-1" disabled={!!busy} aria-expanded={changing} onClick={() => setChanging(!changing)}><RefreshCw className="h-4 w-4" />Rewrite</button>}
            <button className="btn-soft flex-1" disabled={!!busy} onClick={() => confirm('Approve this and post it right now?') && approve(true)}>Post now</button>
            <button className="btn-soft flex-1" disabled={!!busy} onClick={() => confirm('Drop this post? The upload stays in your library.') && run('reject', () => api('POST', `/posts/${post.id}/reject`), 'Dropped.')}>Drop</button>
          </div>
        </div>

        {changing && (
          <form className="space-y-2" onSubmit={e => { e.preventDefault(); run('rewrite', () => api('POST', `/posts/${post.id}/rewrite`, { feedback }), 'Three new captions are ready.') }}>
            <label className="label" htmlFor={`f-${post.id}`}>What should change? (optional)</label>
            <input id={`f-${post.id}`} className="field" value={feedback} onChange={e => setFeedback(e.target.value)} placeholder="Shorter, and mention the base" />
            <button className="btn-main w-full" disabled={!!busy}>{busy === 'rewrite' ? 'Writing…' : 'Write three new captions'}</button>
          </form>
        )}
      </div>
    </article>
  )
}

function TikTok({ post, delivery }) {
  const { say } = useApp()
  const [busy, run] = useAction()
  const [files, setFiles] = useState(null)
  const text = fullText(post.caption, post.hashtags)
  const source = i => `/api/assets/${post.asset.id}/view/${i}?original=1`

  // Fetched ahead of time: phones only open the share sheet straight from a tap.
  useEffect(() => {
    if (!navigator.canShare) return
    let live = true
    Promise.all(post.asset.files.map(async (f, i) => new File([await (await fetch(source(i))).blob()], `post-${i + 1}.${f.name.split('.').pop()}`, { type: f.mime })))
      .then(list => live && navigator.canShare({ files: list }) && setFiles(list)).catch(() => {})
    return () => { live = false }
  }, [post.asset.id])

  const copy = () => navigator.clipboard?.writeText(text).then(() => say('Caption copied.'), () => say('Could not copy. Select the caption by hand.', 'bad'))
  const share = () => {
    copy()
    navigator.share({ files }).catch(err => err.name !== 'AbortError' && say('The share menu did not open. Save the file instead.', 'bad'))
  }

  return (
    <article className="card border-purple-400/40 p-4 sm:p-5">
      <h2 className="font-semibold text-white">Finish this on TikTok</h2>
      <p className="mt-1 text-sm text-slate-400">TikTok doesn't let private tools post for you. Share it to TikTok, then paste the caption.</p>
      <div className="mt-4 flex gap-3">
        <Thumb asset={post.asset} className="h-24 w-20" />
        <p className="max-h-40 min-w-0 flex-1 overflow-y-auto whitespace-pre-line text-sm text-slate-300">{text}</p>
      </div>
      <div className="mt-4 space-y-2">
        {files && <button className="btn-main w-full" onClick={share}><Share2 className="h-4 w-4" />Copy caption and share</button>}
        <div className="flex flex-wrap gap-2">
          {post.asset.files.map((f, i) => (
            <a key={f.name} className="btn-soft flex-1" href={source(i)} download><Download className="h-4 w-4" />Save {post.asset.files.length > 1 ? `file ${i + 1}` : f.kind}</a>
          ))}
          <button className="btn-soft flex-1" onClick={copy}><Copy className="h-4 w-4" />Copy caption</button>
        </div>
        <div className="flex gap-2">
          <button className="btn-soft flex-1" disabled={!!busy} onClick={() => run('done', () => api('POST', `/deliveries/${delivery.id}/posted`), 'Marked as posted.')}><Check className="h-4 w-4" />I posted it</button>
          <button className="btn-soft flex-1" disabled={!!busy} onClick={() => run('skip', () => api('POST', `/deliveries/${delivery.id}/skip`), 'Skipped on TikTok.')}>Skip TikTok</button>
        </div>
      </div>
    </article>
  )
}

function Problem({ post, delivery }) {
  const { state } = useApp()
  const [busy, run] = useAction()
  const unsure = delivery.status === 'unsure'
  const username = state.brands.find(b => b.id === post.brand).account?.username
  const again = () => (!unsure || confirm('Only do this if it is NOT on your Instagram. Otherwise it will appear twice.')) &&
    run('retry', () => api('POST', `/deliveries/${delivery.id}/retry`), 'Trying again.')
  return (
    <article className="card border-amber-400/40 p-4 sm:p-5">
      <h2 className="font-semibold text-white">{unsure ? 'Check whether this went out' : "This didn't post to Instagram"}</h2>
      <p className="mt-1 text-sm text-amber-300">{delivery.error}</p>
      <div className="mt-4 flex items-center gap-3">
        <Thumb asset={post.asset} />
        <p className="line-clamp-3 min-w-0 text-sm text-slate-300">{post.caption}<span className="block text-slate-500">{when(post.scheduled_at)}</span></p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {unsure && username && <a className="btn-soft w-full" href={`https://www.instagram.com/${username}/`} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" />Open Instagram</a>}
        {unsure && <button className="btn-main flex-1" disabled={!!busy} onClick={() => run('posted', () => api('POST', `/deliveries/${delivery.id}/posted`), 'Marked as posted.')}>It's there</button>}
        <button className={`${unsure ? 'btn-soft' : 'btn-main'} flex-1`} disabled={!!busy} onClick={again}>{unsure ? "It's not there, post it" : 'Try again'}</button>
        {!unsure && <button className="btn-soft flex-1" disabled={!!busy} onClick={() => run('skip', () => api('POST', `/deliveries/${delivery.id}/skip`), 'Skipped on Instagram.')}>Skip</button>}
      </div>
    </article>
  )
}
