import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { db } from '../lib/db'
import { data } from '../lib/formato'
import { buscarFotoLayout, layoutsDoCliente } from '../lib/layout'
import type { LayoutFoto } from '../lib/tipos'
import { Icone } from './ui'

// Peças do layout da loja usadas no cliente, no pedido e na rota do motorista.

export const useLayouts = (clienteId?: string | null) =>
  useLiveQuery(() => (clienteId ? layoutsDoCliente(clienteId) : []), [clienteId]) ?? []

// Mostra a foto guardada no celular; se ainda não estiver, busca no servidor.
export function FotoLayout({ caminho, alt, className = '' }: { caminho: string; alt: string; className?: string }) {
  const arq = useLiveQuery(async () => (await db.layoutFotos.get(caminho)) ?? null, [caminho])
  const [url, setUrl] = useState('')
  const [falhou, setFalhou] = useState(false)
  const falta = arq === null

  useEffect(() => {
    if (!arq) { setUrl(''); return }
    const u = URL.createObjectURL(new Blob([arq.dados], { type: 'image/jpeg' }))
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [arq])

  useEffect(() => {
    if (!falta) return
    let vivo = true
    const tentar = () => {
      setFalhou(false)
      buscarFotoLayout(caminho).catch(() => { if (vivo) setFalhou(true) })
    }
    tentar()
    window.addEventListener('online', tentar)
    return () => { vivo = false; window.removeEventListener('online', tentar) }
  }, [falta, caminho])

  if (url) return <img src={url} alt={alt} className={className} draggable={false} />
  return (
    <span className={'flex flex-col items-center justify-center gap-1 bg-stone-200 p-2 text-center text-xs text-stone-500 ' + className}>
      <Icone nome="camera" className="h-6 w-6" />
      {falhou ? (navigator.onLine ? 'Não foi possível abrir' : 'Sem internet') : 'Carregando...'}
    </span>
  )
}

// Tela cheia: passa as fotos com o dedo; toque na foto aproxima.
export function VisorLayout({ fotos, inicio, onFechar }: { fotos: LayoutFoto[]; inicio: number; onFechar: () => void }) {
  const trilho = useRef<HTMLDivElement>(null)
  const [i, setI] = useState(inicio)
  const [zoom, setZoom] = useState(false)
  const foto = fotos[Math.min(i, fotos.length - 1)]

  useEffect(() => {
    const t = trilho.current
    if (t && !zoom) t.scrollTo({ left: i * t.clientWidth, behavior: 'instant' })
    // só ao abrir e ao sair do zoom
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom])

  const ir = (n: number) => {
    const t = trilho.current
    if (t) t.scrollTo({ left: n * t.clientWidth, behavior: 'smooth' })
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onFechar()
      if (e.key === 'ArrowRight' && i < fotos.length - 1) ir(i + 1)
      if (e.key === 'ArrowLeft' && i > 0) ir(i - 1)
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [i, fotos.length, onFechar])

  if (!foto) return null
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white" role="dialog" aria-label="Layout da loja" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold">{foto.titulo || 'Sem nome'}</p>
          <p className="text-xs text-white/70">{i + 1} de {fotos.length} · foto de {data(foto.fotografado_em)}</p>
        </div>
        <button type="button" className="rounded-full bg-white/15 p-2.5" onClick={onFechar} aria-label="Fechar"><Icone nome="fechar" /></button>
      </div>
      {zoom ? (
        <div className="min-h-0 flex-1 overflow-auto" onClick={() => setZoom(false)}>
          <FotoLayout caminho={foto.caminho} alt={foto.titulo} className="w-[250%] max-w-none" />
        </div>
      ) : (
        <div ref={trilho} className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-contain"
          onScroll={(e) => { const t = e.currentTarget; setI(Math.max(0, Math.min(fotos.length - 1, Math.round(t.scrollLeft / t.clientWidth)))) }}>
          {fotos.map((f) => (
            <button type="button" key={f.id} className="flex h-full w-full shrink-0 snap-center items-center justify-center" onClick={() => setZoom(true)} aria-label={`Aproximar ${f.titulo}`}>
              <FotoLayout caminho={f.caminho} alt={f.titulo} className="max-h-full max-w-full object-contain" />
            </button>
          ))}
        </div>
      )}
      <div className="space-y-2 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2">
        {foto.observacao && <p className="max-h-28 overflow-y-auto whitespace-pre-line text-sm">{foto.observacao}</p>}
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="rounded-full bg-white/15 p-2.5 disabled:opacity-30" disabled={zoom || i === 0} onClick={() => ir(i - 1)} aria-label="Foto anterior"><Icone nome="voltar" /></button>
          <p className="text-xs text-white/60">{zoom ? 'Arraste para ver. Toque para voltar.' : 'Toque na foto para aproximar.'}</p>
          <button type="button" className="rounded-full bg-white/15 p-2.5 disabled:opacity-30" disabled={zoom || i >= fotos.length - 1} onClick={() => ir(i + 1)} aria-label="Próxima foto"><Icone nome="voltar" className="h-5 w-5 rotate-180" /></button>
        </div>
      </div>
    </div>, document.body)
}

// Fila de miniaturas; tocar abre em tela cheia.
export function TiraLayout({ fotos }: { fotos: LayoutFoto[] }) {
  const [aberta, setAberta] = useState<number | null>(null)
  if (!fotos.length) return null
  return (
    <>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {fotos.map((f, n) => (
          <button type="button" key={f.id} className="w-24 shrink-0 text-left" onClick={() => setAberta(n)}>
            <FotoLayout caminho={f.caminho} alt={f.titulo} className="h-24 w-24 rounded-xl object-cover" />
            <span className="mt-1 block truncate text-xs font-semibold text-stone-600">{f.titulo || 'Sem nome'}</span>
          </button>
        ))}
      </div>
      {aberta !== null && <VisorLayout fotos={fotos} inicio={aberta} onFechar={() => setAberta(null)} />}
    </>
  )
}

// Cartão pronto (pedido e rota): some quando o cliente ainda não tem foto.
export function CartaoLayout({ clienteId, className = 'cartao' }: { clienteId?: string | null; className?: string }) {
  const fotos = useLayouts(clienteId)
  if (!fotos.length) return null
  return (
    <section className={'space-y-2 ' + className}>
      <h2 className="flex items-center gap-2 font-bold"><Icone nome="camera" className="h-5 w-5 text-marca-700" /> Layout da loja ({fotos.length})</h2>
      <TiraLayout fotos={fotos} />
    </section>
  )
}
