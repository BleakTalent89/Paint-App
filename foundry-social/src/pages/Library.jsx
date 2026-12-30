import { useRef, useState } from 'react'
import { Plus, Trash2, Upload } from 'lucide-react'
import { api, stillFrom } from '../api'
import { Empty, Page, Thumb, useAction, useApp } from '../ui'

export default function Library() {
  const { state } = useApp()
  const [brand, setBrand] = useState(state.brands[0].id)
  const assets = state.assets.filter(a => a.brand === brand)
  return (
    <Page title="Library" hint="What your posts are made from.">
      <div className="mb-5 flex gap-2" role="group" aria-label="Brand">
        {state.brands.map(b => (
          <button key={b.id} aria-pressed={brand === b.id} onClick={() => setBrand(b.id)}
            className={`btn flex-1 border ${brand === b.id ? 'border-purple-400 bg-purple-500/10 text-white' : 'border-white/15 text-slate-400'}`}>{b.name}</button>
        ))}
      </div>
      <Uploader key={brand} brand={brand} />
      <section className="mt-8">
        <h2 className="mb-3 text-sm font-semibold text-slate-300">Uploads</h2>
        {assets.length ? <ul className="card divide-y divide-white/10">{assets.map(a => <Asset key={a.id} asset={a} />)}</ul>
          : <Empty title="No uploads yet"><p>Add your own renders, print photos or video above.</p></Empty>}
      </section>
      <Products key={`p-${brand}`} brand={brand} />
    </Page>
  )
}

function Uploader({ brand }) {
  const { state } = useApp()
  const [busy, run] = useAction()
  const [files, setFiles] = useState([])
  const [together, setTogether] = useState(true)
  const [note, setNote] = useState('')
  const [productId, setProductId] = useState('')
  const [progress, setProgress] = useState('')
  const input = useRef(null)
  const products = state.products.filter(p => p.brand === brand)
  const tooMany = together && files.length > 10

  const send = () => run('upload', async () => {
    const groups = together ? [files] : files.map(f => [f])
    let n = 0
    for (const group of groups) {
      const { id } = await api('POST', '/assets', { brand, note, productId: productId || null })
      for (const file of group) {
        setProgress(`Uploading ${++n} of ${files.length}…`)
        const { index, kind } = await api('PUT', `/assets/${id}/files`, file)
        const still = kind === 'video' && await stillFrom(file)
        if (still) await api('PUT', `/assets/${id}/files/${index}/poster`, still, { 'Content-Type': 'image/jpeg' })
      }
      await api('POST', `/assets/${id}/finish`)
    }
  }, 'Uploaded.').then(ok => {
    setProgress('')
    if (!ok) return
    setFiles([]); setNote('')
    input.current.value = ''
  })

  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <label className="flex min-h-[7rem] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 p-4 text-center hover:bg-white/5 focus-within:outline focus-within:outline-2 focus-within:outline-purple-400">
        <Upload className="h-6 w-6 text-purple-300" />
        <span className="text-sm font-semibold text-slate-100">{files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} chosen` : 'Choose photos or video'}</span>
        <span className="text-sm text-slate-400">JPEG, PNG, WebP, MP4 or MOV, up to 300 MB each</span>
        <input ref={input} type="file" multiple className="sr-only" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" onChange={e => setFiles([...e.target.files])} />
      </label>
      {files.length > 1 && (
        <fieldset className="space-y-2 text-sm">
          <legend className="label">These are</legend>
          <label className="flex min-h-[36px] items-center gap-3"><input type="radio" name="together" checked={together} onChange={() => setTogether(true)} className="h-4 w-4 accent-purple-500" />One swipeable post</label>
          <label className="flex min-h-[36px] items-center gap-3"><input type="radio" name="together" checked={!together} onChange={() => setTogether(false)} className="h-4 w-4 accent-purple-500" />{files.length} separate posts</label>
          {tooMany && <p className="text-amber-300">One post can hold 10 files at most.</p>}
        </fieldset>
      )}
      {files.length > 0 && (
        <>
          <div>
            <label className="label" htmlFor="note">What does it show? (optional, but captions get better)</label>
            <input id="note" className="field" value={note} onChange={e => setNote(e.target.value)} placeholder="First test print, straight off the plate" />
          </div>
          <div>
            <label className="label" htmlFor="product">Product</label>
            <select id="product" className="field" value={productId} onChange={e => setProductId(e.target.value)}>
              <option value="">None, just the brand</option>
              {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <button className="btn-main w-full" disabled={!!busy || tooMany} onClick={send}>{progress || 'Upload'}</button>
        </>
      )}
    </section>
  )
}

function Asset({ asset }) {
  const { state, go } = useApp()
  const [busy, run] = useAction()
  const product = state.products.find(p => p.id === asset.product_id)
  return (
    <li className="flex items-center gap-3 p-4">
      <Thumb asset={asset} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="truncate text-slate-100">{asset.note || product?.name || 'No description'}</p>
        <p className="text-slate-400">{asset.used ? 'Used in a post' : 'Not used yet'}{asset.note && product ? ` · ${product.name}` : ''}</p>
      </div>
      <button className="btn-soft flex-none px-3" disabled={!!busy} onClick={() => run('post', () => api('POST', '/posts', { assetId: asset.id }), 'Ready to look over.').then(ok => ok && go('approve'))}>
        {busy === 'post' ? 'Writing…' : 'Make post'}</button>
      <button className="btn flex-none px-2 text-slate-400 hover:text-red-300" aria-label="Remove upload" disabled={!!busy}
        onClick={() => confirm('Remove this from your library? Posts already made from it are kept.') && run('remove', () => api('DELETE', `/assets/${asset.id}`), 'Removed.')}><Trash2 className="h-4 w-4" /></button>
    </li>
  )
}

const BLANK = { name: '', available: false, link: '', offer: '', notes: '' }

function Products({ brand }) {
  const { state } = useApp()
  const [editing, setEditing] = useState(null)
  const products = state.products.filter(p => p.brand === brand)
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-300">Products</h2>
          <p className="text-sm text-slate-400">Add prices and offers here so captions get them right.</p>
        </div>
        <button className="btn-soft flex-none" onClick={() => setEditing({ ...BLANK, brand })}><Plus className="h-4 w-4" />Add</button>
      </div>
      {editing && !editing.id && <ProductForm product={editing} close={() => setEditing(null)} />}
      {products.length > 0 && (
        <ul className="card divide-y divide-white/10">
          {products.map(p => editing?.id === p.id
            ? <li key={p.id}><ProductForm product={p} close={() => setEditing(null)} /></li>
            : <li key={p.id} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold text-slate-100">{p.name}</p>
                  <p className="text-slate-400">{p.available ? 'On sale' : 'Not on sale yet'}{p.offer && ` · ${p.offer}`}</p>
                </div>
                <button className="btn-soft px-3" onClick={() => setEditing(p)}>Edit</button>
              </li>)}
        </ul>
      )}
    </section>
  )
}

function ProductForm({ product, close }) {
  const [busy, run] = useAction()
  const [form, setForm] = useState({ ...product, available: Boolean(product.available) })
  const field = key => ({ id: `product-${key}`, className: 'field', value: form[key], onChange: e => setForm({ ...form, [key]: e.target.value }) })
  const save = e => {
    e.preventDefault()
    run('save', () => api('POST', product.id ? `/products/${product.id}` : '/products', form), 'Product saved.').then(ok => ok && close())
  }
  return (
    <form onSubmit={save} className={`space-y-4 p-4 ${product.id ? '' : 'card mb-3'}`}>
      <div><label className="label" htmlFor="product-name">Name</label><input {...field('name')} required maxLength={120} /></div>
      <label className="flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-purple-500" checked={form.available} onChange={e => setForm({ ...form, available: e.target.checked })} />People can buy this now</label>
      <div><label className="label" htmlFor="product-offer">Price or offer (optional)</label><input {...field('offer')} placeholder="$12, or 20% off until Sunday" /></div>
      <div><label className="label" htmlFor="product-link">Product link (optional)</label><input {...field('link')} type="url" placeholder="https://" /></div>
      <div><label className="label" htmlFor="product-notes">Details captions can use</label><textarea {...field('notes')} rows={3} placeholder="What's included, material, scale, what makes it different" /></div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-main flex-1" disabled={!!busy}>Save</button>
        <button type="button" className="btn-soft flex-1" onClick={close}>Cancel</button>
        {product.id && <button type="button" className="btn-soft text-red-300" disabled={!!busy} onClick={() => confirm(`Remove ${product.name}?`) && run('remove', () => api('DELETE', `/products/${product.id}`), 'Removed.').then(ok => ok && close())}>Remove</button>}
      </div>
    </form>
  )
}
