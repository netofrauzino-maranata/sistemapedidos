import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { brl } from '../lib/formato'
import { lucro, margem, type Soma } from '../lib/margem'

// Dois painéis com o mesmo eixo de datas: margem (linha) em cima e lucro (colunas) embaixo.
// Tocar ou arrastar escolhe a data e mostra os números no quadro.

export interface Ponto { chave: string; rotulo: string; completo: string; soma: Soma | null }
export const pct = (v: number | null) => (v === null ? '-' : `${v.toFixed(1).replace('.', ',')}%`)

function escala(min: number, max: number, partes: number) {
  const bruto = (max - min || 1) / partes
  const base = 10 ** Math.floor(Math.log10(bruto))
  const passo = [1, 2, 5, 10].map((m) => m * base).find((p) => p >= bruto)!
  const ini = Math.floor(min / passo + 1e-9) * passo, fim = Math.ceil(max / passo - 1e-9) * passo
  const marcas: number[] = []
  for (let v = ini; v <= fim + passo / 2; v += passo) marcas.push(Number(v.toFixed(6)))
  return { ini, fim: fim === ini ? ini + passo : fim, marcas }
}
const curto = (v: number) => (Math.abs(v) >= 1000 ? `${String(Number((v / 1000).toFixed(1))).replace('.', ',')} mil` : String(v))

const ESQ = 44, DIR = 10, TOPO = 18, H1 = 150, VAO = 38, H2 = 84, BASE = 20
const ALTURA = TOPO + H1 + VAO + H2 + BASE

export function GraficoMargem({ pontos, media }: { pontos: Ponto[]; media: number }) {
  const caixa = useRef<HTMLDivElement>(null)
  const [largura, setLargura] = useState(340)
  const [escolhido, setEscolhido] = useState<string | null>(null)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setLargura(Math.max(240, e.contentRect.width)))
    if (caixa.current) o.observe(caixa.current)
    return () => o.disconnect()
  }, [])

  const comVenda = pontos.map((p, i) => ({ ...p, i, m: p.soma ? margem(p.soma) : null, l: p.soma ? lucro(p.soma) : 0 })).filter((p) => p.m !== null) as (Ponto & { i: number; m: number; l: number; soma: Soma })[]
  if (!comVenda.length) return null
  const atual = comVenda.find((p) => p.chave === escolhido) ?? comVenda[comVenda.length - 1]

  const faixa = (largura - ESQ - DIR) / pontos.length
  const x = (i: number) => ESQ + faixa * (i + 0.5)
  const ms = [...comVenda.map((p) => p.m), media]
  const e1 = escala(Math.min(...ms) - 1, Math.max(...ms) + 1, 4)
  const y1 = (v: number) => TOPO + H1 - ((v - e1.ini) / (e1.fim - e1.ini)) * H1
  const e2 = escala(Math.min(0, ...comVenda.map((p) => p.l)), Math.max(0, ...comVenda.map((p) => p.l)), 2)
  const topo2 = TOPO + H1 + VAO
  const y2 = (v: number) => topo2 + H2 - ((v - e2.ini) / (e2.fim - e2.ini)) * H2
  const barra = Math.max(1, Math.min(20, faixa - 2))
  const salto = Math.max(1, Math.ceil(pontos.length / Math.floor((largura - ESQ - DIR) / 46)))
  const raio = faixa >= 9 ? 4 : faixa >= 7 ? 3 : 0

  function coluna(p: { i: number; l: number }) {
    const a = x(p.i) - barra / 2, b = a + barra, z = y2(0), t = y2(p.l), s = p.l >= 0 ? 1 : -1
    const r = Math.min(4, barra / 2, Math.abs(z - t))
    return `M${a},${z}V${t + s * r}Q${a},${t} ${a + r},${t}H${b - r}Q${b},${t} ${b},${t + s * r}V${z}Z`
  }
  function apontar(e: PointerEvent<SVGSVGElement>) {
    if (e.pointerType === 'mouse' || e.type === 'pointerdown' || e.buttons) {
      const px = e.clientX - e.currentTarget.getBoundingClientRect().left
      setEscolhido(comVenda.reduce((a, b) => (Math.abs(x(b.i) - px) < Math.abs(x(a.i) - px) ? b : a)).chave)
    }
  }
  function tecla(e: KeyboardEvent) {
    const passo = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!passo) return
    e.preventDefault()
    const k = comVenda.findIndex((p) => p.chave === atual.chave) + passo
    if (comVenda[k]) setEscolhido(comVenda[k].chave)
  }

  return (
    <div>
      <div className="mb-3 rounded-xl bg-marca-50 px-3 py-2" aria-live="polite">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">{atual.completo}</p>
          <p className="text-lg font-extrabold">{pct(atual.m)}</p>
        </div>
        <p className="text-xs text-stone-600">Vendeu {brl(atual.soma.venda)} · custo {brl(atual.soma.custo)} · lucro <b>{brl(atual.l)}</b></p>
      </div>
      <div ref={caixa}>
        <svg width={largura} height={ALTURA} role="img" tabIndex={0} onKeyDown={tecla} onPointerDown={apontar} onPointerMove={apontar}
          aria-label={`Margem e lucro por data. Média do período ${pct(media)}. Use as setas para percorrer as datas.`}
          className="block max-w-full touch-pan-y select-none rounded outline-none focus-visible:ring-2 focus-visible:ring-marca-200" fontSize={11}>
          <text x={0} y={10} className="fill-stone-600 font-semibold">Margem (lucro ÷ venda)</text>
          {e1.marcas.map((v) => (
            <g key={v}>
              <line x1={ESQ} x2={largura - DIR} y1={y1(v)} y2={y1(v)} className="stroke-stone-200" />
              <text x={ESQ - 6} y={y1(v) + 4} textAnchor="end" className="fill-stone-500">{String(v).replace('.', ',')}%</text>
            </g>
          ))}
          <line x1={x(atual.i)} x2={x(atual.i)} y1={TOPO} y2={topo2 + H2} className="stroke-stone-400" />
          <line x1={ESQ} x2={largura - DIR} y1={y1(media)} y2={y1(media)} strokeWidth={1.5} strokeDasharray="6 4" className="stroke-stone-500" />
          <polyline points={comVenda.map((p) => `${x(p.i)},${y1(p.m)}`).join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-marca-700" />
          {comVenda.map((p) => (raio > 0 || p.chave === atual.chave || comVenda.length === 1) && (
            <circle key={p.chave} cx={x(p.i)} cy={y1(p.m)} r={p.chave === atual.chave ? 6 : raio || 4} strokeWidth={2}
              className={'stroke-white ' + (p.m < media ? 'fill-apoio' : 'fill-marca-700')} />
          ))}

          <text x={0} y={topo2 - 10} className="fill-stone-600 font-semibold">Lucro (R$)</text>
          {e2.marcas.map((v) => (
            <g key={v}>
              <line x1={ESQ} x2={largura - DIR} y1={y2(v)} y2={y2(v)} className={v === 0 ? 'stroke-stone-400' : 'stroke-stone-200'} />
              <text x={ESQ - 6} y={y2(v) + 4} textAnchor="end" className="fill-stone-500">{curto(v)}</text>
            </g>
          ))}
          {comVenda.map((p) => <path key={p.chave} d={coluna(p)} className={p.chave === atual.chave ? 'fill-marca-800' : 'fill-marca-500'} />)}
          {pontos.map((p, i) => i % salto === 0 && <text key={p.chave} x={x(i)} y={ALTURA - 5} textAnchor="middle" className="fill-stone-500">{p.rotulo}</text>)}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-marca-700" /> Na média ou acima</span>
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-apoio" /> Abaixo da média</span>
        <span className="flex items-center gap-1.5"><i className="w-4 border-t-2 border-dashed border-stone-500" /> Média do período: {pct(media)}</span>
      </div>
    </div>
  )
}
