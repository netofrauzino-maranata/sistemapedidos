import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { brl } from '../lib/formato'
import { curto, escala } from './grafico'

// Colunas de venda por data, com a média. Tocar ou arrastar escolhe a data e mostra os números no quadro.
export interface Coluna { chave: string; rotulo: string; completo: string; valor: number; detalhe: string }
const ESQ = 44, DIR = 6, TOPO = 8, H = 150, BASE = 22

export function GraficoVendas({ colunas, media, nomeMedia }: { colunas: Coluna[]; media: number; nomeMedia: string }) {
  const caixa = useRef<HTMLDivElement>(null)
  const [largura, setLargura] = useState(320)
  const [escolhida, setEscolhida] = useState<string | null>(null)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setLargura(Math.max(220, e.contentRect.width)))
    if (caixa.current) o.observe(caixa.current)
    return () => o.disconnect()
  }, [])
  if (!colunas.length) return null
  const maior = colunas.reduce((a, b) => (b.valor > a.valor ? b : a))
  const atual = colunas.find((c) => c.chave === escolhida) ?? maior
  const faixa = (largura - ESQ - DIR) / colunas.length
  const barra = Math.max(1, Math.min(24, faixa - 2))
  const e = escala(0, Math.max(maior.valor, media, 1), 4)
  const x = (i: number) => ESQ + faixa * (i + 0.5)
  const y = (v: number) => TOPO + H - (v / e.fim) * H
  const salto = Math.max(1, Math.ceil(colunas.length / Math.floor((largura - ESQ - DIR) / 44)))

  function forma(i: number, v: number) {
    const a = x(i) - barra / 2, b = a + barra, t = y(v), r = Math.min(4, barra / 2, y(0) - t)
    return `M${a},${y(0)}V${t + r}Q${a},${t} ${a + r},${t}H${b - r}Q${b},${t} ${b},${t + r}V${y(0)}Z`
  }
  function apontar(ev: PointerEvent<SVGSVGElement>) {
    if (ev.pointerType !== 'mouse' && ev.type !== 'pointerdown' && !ev.buttons) return
    const i = Math.floor((ev.clientX - ev.currentTarget.getBoundingClientRect().left - ESQ) / faixa)
    setEscolhida(colunas[Math.max(0, Math.min(colunas.length - 1, i))].chave)
  }
  function tecla(ev: KeyboardEvent) {
    const passo = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0
    const c = passo && colunas[colunas.indexOf(atual) + passo]
    if (c) { ev.preventDefault(); setEscolhida(c.chave) }
  }

  return (
    <div>
      <div className="mb-3 rounded-xl bg-marca-50 px-3 py-2" aria-live="polite">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-sm font-semibold">{atual.completo}{atual === maior && <span className="font-normal text-stone-500"> · o maior</span>}</p>
          <p className="text-lg font-extrabold">{brl(atual.valor)}</p>
        </div>
        <p className="text-xs text-stone-600">{atual.detalhe}</p>
      </div>
      <div ref={caixa}>
        <svg width={largura} height={TOPO + H + BASE} role="img" tabIndex={0} onKeyDown={tecla} onPointerDown={apontar} onPointerMove={apontar} fontSize={11}
          aria-label={`Venda por data. ${nomeMedia}: ${brl(media)}. Use as setas para percorrer as datas.`}
          className="block max-w-full touch-pan-y select-none rounded outline-none focus-visible:ring-2 focus-visible:ring-marca-200">
          {e.marcas.map((v) => (
            <g key={v}>
              <line x1={ESQ} x2={largura - DIR} y1={y(v)} y2={y(v)} className={v === 0 ? 'stroke-stone-400' : 'stroke-stone-200'} />
              <text x={ESQ - 6} y={y(v) + 4} textAnchor="end" className="fill-stone-500">{curto(v)}</text>
            </g>
          ))}
          {colunas.map((c, i) => c.valor > 0 && <path key={c.chave} d={forma(i, c.valor)} className={c === atual ? 'fill-marca-800' : 'fill-marca-500'} />)}
          <line x1={ESQ} x2={largura - DIR} y1={y(media)} y2={y(media)} strokeWidth={1.5} strokeDasharray="6 4" className="stroke-stone-600" />
          {colunas.map((c, i) => i % salto === 0 && <text key={c.chave} x={x(i)} y={TOPO + H + BASE - 6} textAnchor="middle" className="fill-stone-500">{c.rotulo}</text>)}
        </svg>
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-stone-600"><i className="w-4 border-t-2 border-dashed border-stone-600" /> {nomeMedia}: <b>{brl(media)}</b></p>
    </div>
  )
}
