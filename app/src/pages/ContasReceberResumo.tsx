import { useEffect, useMemo, useState } from 'react'
import { Aviso, Folha, Icone, Vazio } from '../components/ui'
import { brl, data, dataHora, hojeISO } from '../lib/formato'
import { useEmpresa, useFormas } from '../lib/hooks'
import { abrirPdf, compartilharPdf, pdfRelatorio, type LinhaRelatorio } from '../lib/pdf'
import { supabase } from '../lib/supabase'
import type { Titulo } from './ContasReceber'

// Resumo das contas a receber: período escolhido (emitido, recebido,
// descontos, juros), posição de hoje (aberto, vencido, a vencer por faixa),
// mês a mês dos últimos 12 meses e recebido por forma. Tocar num número
// abre a lista. Tudo calculado aqui com os títulos e baixas do servidor.

interface Baixa {
  id: string; conta_id: string; data: string; valor: number; desconto: number; juros: number
  forma_pagamento_id: string | null; estornado: boolean
}
type Periodo = 'mes' | 'anterior' | 'escolher' | 'livre'
type Detalhe = { titulo: string; titulos?: Titulo[]; baixas?: Baixa[] }

// O Supabase devolve no máximo 1000 linhas por vez: busca em páginas.
async function todos<T>(tabela: string, filtro: (q: ReturnType<ReturnType<typeof supabase.from>['select']>) => typeof q) {
  const saida: T[] = []
  for (let i = 0; ; i += 1000) {
    const { data: d, error } = await filtro(supabase.from(tabela).select('*')).range(i, i + 999)
    if (error) throw error
    saida.push(...((d ?? []) as T[]))
    if (!d || d.length < 1000) return saida
  }
}

const iso = (d: Date) => d.toLocaleDateString('en-CA')
const mesDe = (s: string) => s.slice(0, 7)
const NOME_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const rotuloMes = (m: string) => `${NOME_MES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`
function somaDias(base: string, n: number) { const d = new Date(base + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d) }
const nomeTit = (t: Titulo) => t.cliente_fantasia || t.cliente_nome

export default function ResumoReceber({ onAbrirTitulo }: { onAbrirTitulo: (t: Titulo) => void }) {
  const empresa = useEmpresa()
  const formas = useFormas()
  const hoje = hojeISO()
  const [periodo, setPeriodo] = useState<Periodo>('mes')
  const [mesEsc, setMesEsc] = useState(hoje.slice(0, 7))
  const [deL, setDeL] = useState(hoje.slice(0, 8) + '01')
  const [ateL, setAteL] = useState(hoje)
  const [titulos, setTitulos] = useState<Titulo[] | null>(null)
  const [baixas, setBaixas] = useState<Baixa[]>([])
  const [erro, setErro] = useState('')
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null)

  useEffect(() => {
    let ativo = true
    Promise.all([
      todos<Titulo>('vw_contas_receber', (q) => q.eq('ativo', true).order('vencimento')),
      todos<Baixa>('recebimentos', (q) => q.eq('estornado', false).order('data')),
    ]).then(([t, b]) => { if (ativo) { setTitulos(t); setBaixas(b) } })
      .catch((e: Error) => ativo && setErro(navigator.onLine ? e.message : 'Sem internet. O resumo precisa de conexão.'))
    return () => { ativo = false }
  }, [])

  const [ini, fim, nomePeriodo] = useMemo((): [string, string, string] => {
    const hj = new Date(hoje + 'T12:00:00')
    if (periodo === 'mes') return [hoje.slice(0, 8) + '01', iso(new Date(hj.getFullYear(), hj.getMonth() + 1, 0)), `Mês de ${rotuloMes(hoje.slice(0, 7))}`]
    if (periodo === 'anterior') {
      const a = new Date(hj.getFullYear(), hj.getMonth() - 1, 1)
      return [iso(a), iso(new Date(hj.getFullYear(), hj.getMonth(), 0)), `Mês de ${rotuloMes(iso(a).slice(0, 7))}`]
    }
    if (periodo === 'escolher') {
      const [y, m] = mesEsc.split('-').map(Number)
      return [`${mesEsc}-01`, iso(new Date(y, m, 0)), `Mês de ${rotuloMes(mesEsc)}`]
    }
    return [deL, ateL, `${data(deL)} a ${data(ateL)}`]
  }, [periodo, mesEsc, deL, ateL, hoje])

  const r = useMemo(() => {
    if (!titulos) return null
    const porId = new Map(titulos.map((t) => [t.id, t]))
    const dentro = (d: string) => d >= ini && d <= fim
    const emitidos = titulos.filter((t) => dentro(t.emissao))
    const baixasPer = baixas.filter((b) => dentro(b.data) && porId.has(b.conta_id))
    const abertos = titulos.filter((t) => Number(t.saldo) > 0.004)
    const vencidos = abertos.filter((t) => t.vencimento < hoje)
    const aVencer = abertos.filter((t) => t.vencimento >= hoje)
    const faixa = (a: number, b: number) => aVencer.filter((t) => t.vencimento >= somaDias(hoje, a) && t.vencimento <= somaDias(hoje, b))
    const faixas: [string, Titulo[]][] = [
      ['Vence hoje', faixa(0, 0)], ['Próximos 7 dias', faixa(1, 7)], ['8 a 30 dias', faixa(8, 30)], ['Depois de 30 dias', aVencer.filter((t) => t.vencimento > somaDias(hoje, 30))],
    ]
    // últimos 12 meses (inclui o atual)
    const hj = new Date(hoje + 'T12:00:00')
    const meses = Array.from({ length: 12 }, (_, k) => iso(new Date(hj.getFullYear(), hj.getMonth() - k, 1)).slice(0, 7))
    const mensal = meses.map((m) => {
      const em = titulos.filter((t) => mesDe(t.emissao) === m)
      const bx = baixas.filter((b) => mesDe(b.data) === m && porId.has(b.conta_id))
      const ab = em.filter((t) => Number(t.saldo) > 0.004)
      return { m, emitidos: em, baixas: bx, abertos: ab, emitido: soma(em, 'valor'), recebido: somaB(bx, 'valor'), aberto: soma(ab, 'saldo') }
    })
    const porForma = new Map<string, Baixa[]>()
    baixasPer.forEach((b) => {
      const f = b.forma_pagamento_id ?? porId.get(b.conta_id)?.forma_pagamento_id ?? ''
      porForma.set(f, [...(porForma.get(f) ?? []), b])
    })
    return {
      porId, emitidos, baixasPer, abertos, vencidos, aVencer, faixas, mensal,
      porForma: [...porForma.entries()].sort((a, b) => somaB(b[1], 'valor') - somaB(a[1], 'valor')),
    }
  }, [titulos, baixas, ini, fim, hoje])

  const nomeForma = (id: string) => formas.find((f) => f.id === id)?.nome ?? 'Sem forma'

  function gerarPdf() {
    if (!r) return pdfRelatorio({ empresa, titulo: 'Resumo', cabecalho: [], linhas: [] })
    const linhas: LinhaRelatorio[] = [
      { grupo: ['Mês a mês (últimos 12 meses)', '', '', ''] },
      ...r.mensal.map((x) => [rotuloMes(x.m), brl(x.emitido), brl(x.recebido), brl(x.aberto)]),
      { grupo: ['A vencer', '', '', ''] },
      ...r.faixas.map(([n, l]) => [n, `${l.length} título(s)`, '', brl(soma(l, 'saldo'))]),
      { grupo: [`Recebido por forma (${nomePeriodo})`, '', '', ''] },
      ...r.porForma.map(([f, l]) => [nomeForma(f), `${l.length} baixa(s)`, brl(somaB(l, 'valor')), '']),
    ]
    return pdfRelatorio({
      empresa, titulo: 'Resumo de contas a receber', subtitulo: `${nomePeriodo} · posição de ${dataHora(new Date().toISOString())}`,
      info: [
        ['Emitido no período', brl(soma(r.emitidos, 'valor'))], ['Recebido no período', brl(somaB(r.baixasPer, 'valor'))],
        ['Descontos', brl(somaB(r.baixasPer, 'desconto'))], ['Juros/multa', brl(somaB(r.baixasPer, 'juros'))],
        ['Em aberto hoje', brl(soma(r.abertos, 'saldo'))], ['Vencido hoje', brl(soma(r.vencidos, 'saldo'))],
        ['A vencer', brl(soma(r.aVencer, 'saldo'))], ['Títulos em aberto', String(r.abertos.length)],
      ],
      cabecalho: ['', 'Emitido', 'Recebido', 'Em aberto'], linhas, direita: [1, 2, 3],
    })
  }

  if (erro) return <Aviso tipo="erro">{erro}</Aviso>
  if (!r) return <p className="text-center text-sm text-stone-500">Carregando...</p>


  return (
    <div className="space-y-3">
      <section className="cartao space-y-2 p-3">
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-stone-100 p-1 text-xs font-semibold">
          {([['mes', 'Este mês'], ['anterior', 'Mês passado'], ['escolher', 'Escolher mês'], ['livre', 'De / até']] as [Periodo, string][]).map(([k, n]) => (
            <button key={k} className={'rounded-lg py-2 ' + (periodo === k ? 'bg-white text-marca-700 shadow-sm' : 'text-stone-500')} onClick={() => setPeriodo(k)}>{n}</button>
          ))}
        </div>
        {periodo === 'escolher' && <input type="month" className="campo" value={mesEsc} onChange={(e) => e.target.value && setMesEsc(e.target.value)} />}
        {periodo === 'livre' && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-stone-500">De<input type="date" className="campo" value={deL} onChange={(e) => e.target.value && setDeL(e.target.value)} /></label>
            <label className="text-xs text-stone-500">Até<input type="date" className="campo" value={ateL} onChange={(e) => e.target.value && setAteL(e.target.value)} /></label>
          </div>
        )}
        <p className="text-xs text-stone-500">{nomePeriodo} ({data(ini)} a {data(fim)})</p>
      </section>

      <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">No período</p>
      <div className="grid grid-cols-2 gap-2">
        <Cartao rotulo="Entrou (títulos emitidos)" valor={soma(r.emitidos, 'valor')} sub={`${r.emitidos.length} título(s)`}
          onClick={() => setDetalhe({ titulo: `Emitidos · ${nomePeriodo}`, titulos: r.emitidos })} />
        <Cartao rotulo="Recebido" valor={somaB(r.baixasPer, 'valor')} sub={`${r.baixasPer.length} baixa(s)`} cor="text-emerald-700"
          onClick={() => setDetalhe({ titulo: `Recebido · ${nomePeriodo}`, baixas: r.baixasPer })} />
        <Cartao rotulo="Descontos dados" valor={somaB(r.baixasPer, 'desconto')} />
        <Cartao rotulo="Juros / multa" valor={somaB(r.baixasPer, 'juros')} />
      </div>

      <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Posição de hoje</p>
      <div className="grid grid-cols-3 gap-2">
        <Cartao rotulo="Em aberto" valor={soma(r.abertos, 'saldo')} sub={`${r.abertos.length} tít.`} onClick={() => setDetalhe({ titulo: 'Em aberto', titulos: r.abertos })} />
        <Cartao rotulo="Vencido" valor={soma(r.vencidos, 'saldo')} sub={`${r.vencidos.length} tít.`} cor="text-red-700" onClick={() => setDetalhe({ titulo: 'Vencidos', titulos: r.vencidos })} />
        <Cartao rotulo="A vencer" valor={soma(r.aVencer, 'saldo')} sub={`${r.aVencer.length} tít.`} onClick={() => setDetalhe({ titulo: 'A vencer', titulos: r.aVencer })} />
      </div>

      <section className="cartao p-0">
        <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-stone-500">A vencer</p>
        <ul className="divide-y divide-stone-100">
          {r.faixas.map(([n, l]) => (
            <li key={n}><button className="flex w-full items-center justify-between px-4 py-2.5 text-sm" onClick={() => setDetalhe({ titulo: n, titulos: l })}>
              <span>{n} <span className="text-xs text-stone-500">· {l.length} título(s)</span></span><b>{brl(soma(l, 'saldo'))}</b>
            </button></li>
          ))}
        </ul>
      </section>

      <section className="cartao p-0">
        <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-stone-500">Mês a mês</p>
        <div className="grid grid-cols-4 gap-1 px-4 pt-2 text-[11px] font-semibold uppercase text-stone-500">
          <span>Mês</span><span className="text-right">Emitido</span><span className="text-right">Recebido</span><span className="text-right">Em aberto</span>
        </div>
        <ul className="divide-y divide-stone-100">
          {r.mensal.map((x) => (
            <li key={x.m} className="grid grid-cols-4 gap-1 px-4 py-2 text-sm">
              <span className="font-semibold">{rotuloMes(x.m)}</span>
              <button className="text-right" onClick={() => setDetalhe({ titulo: `Emitidos em ${rotuloMes(x.m)}`, titulos: x.emitidos })}>{brl(x.emitido)}</button>
              <button className="text-right text-emerald-700" onClick={() => setDetalhe({ titulo: `Recebido em ${rotuloMes(x.m)}`, baixas: x.baixas })}>{brl(x.recebido)}</button>
              <button className={'text-right ' + (x.aberto > 0 ? 'font-semibold' : 'text-stone-400')} onClick={() => setDetalhe({ titulo: `Em aberto de ${rotuloMes(x.m)}`, titulos: x.abertos })}>{brl(x.aberto)}</button>
            </li>
          ))}
        </ul>
        <p className="px-4 pb-3 text-xs text-stone-500">Em aberto = quanto dos títulos emitidos naquele mês ainda falta receber hoje.</p>
      </section>

      <section className="cartao p-0">
        <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-stone-500">Recebido por forma · {nomePeriodo}</p>
        {!r.porForma.length && <p className="px-4 py-3 text-sm text-stone-500">Nenhuma baixa no período.</p>}
        <ul className="divide-y divide-stone-100">
          {r.porForma.map(([f, l]) => (
            <li key={f}><button className="flex w-full items-center justify-between px-4 py-2.5 text-sm" onClick={() => setDetalhe({ titulo: `${nomeForma(f)} · ${nomePeriodo}`, baixas: l })}>
              <span>{nomeForma(f)} <span className="text-xs text-stone-500">· {l.length} baixa(s)</span></span><b>{brl(somaB(l, 'valor'))}</b>
            </button></li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-2 gap-2 pb-4">
        <button className="btn-secundario" onClick={() => abrirPdf(gerarPdf())}><Icone nome="pdf" /> Ver PDF</button>
        <button className="btn-secundario" onClick={() => void compartilharPdf(gerarPdf(), 'resumo-contas-a-receber.pdf')}><Icone nome="exportar" /> Enviar PDF</button>
      </div>

      {detalhe && (
        <Folha aberta onFechar={() => setDetalhe(null)} titulo={detalhe.titulo}>
          {detalhe.titulos && (
            <>
              <p className="mb-2 text-xs text-stone-500">{detalhe.titulos.length} título(s) · valor {brl(soma(detalhe.titulos, 'valor'))} · saldo {brl(soma(detalhe.titulos, 'saldo'))}</p>
              {!detalhe.titulos.length && <Vazio texto="Nenhum título." />}
              <ul className="divide-y divide-stone-100 text-sm">
                {detalhe.titulos.map((t) => (
                  <li key={t.id}><button className="flex w-full items-center gap-2 py-2 text-left" onClick={() => { setDetalhe(null); onAbrirTitulo(t) }}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{t.cliente_codigo} {nomeTit(t)}</p>
                      <p className="text-xs text-stone-500">{t.numero} · emissão {data(t.emissao)} · venc. {data(t.vencimento)}</p>
                    </div>
                    <div className="text-right">
                      <p className={'font-bold ' + (t.situacao === 'vencido' ? 'text-red-700' : t.situacao === 'pago' ? 'text-emerald-700' : '')}>{brl(Number(t.saldo) > 0 ? t.saldo : t.valor)}</p>
                      <p className="text-xs text-stone-500">{t.situacao === 'pago' ? 'pago' : t.situacao}</p>
                    </div>
                  </button></li>
                ))}
              </ul>
            </>
          )}
          {detalhe.baixas && (
            <>
              <p className="mb-2 text-xs text-stone-500">{detalhe.baixas.length} baixa(s) · {brl(somaB(detalhe.baixas, 'valor'))}</p>
              {!detalhe.baixas.length && <Vazio texto="Nenhuma baixa." />}
              <ul className="divide-y divide-stone-100 text-sm">
                {detalhe.baixas.map((b) => {
                  const t = r.porId.get(b.conta_id)
                  return (
                    <li key={b.id}><button className="flex w-full items-center gap-2 py-2 text-left" onClick={() => { if (t) { setDetalhe(null); onAbrirTitulo(t) } }}>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{t ? `${t.cliente_codigo} ${nomeTit(t)}` : 'Título'}</p>
                        <p className="text-xs text-stone-500">{data(b.data)} · título {t?.numero} · {nomeForma(b.forma_pagamento_id ?? t?.forma_pagamento_id ?? '')}</p>
                      </div>
                      <b className="text-emerald-700">{brl(b.valor)}</b>
                    </button></li>
                  )
                })}
              </ul>
            </>
          )}
        </Folha>
      )}
    </div>
  )
}

function Cartao({ rotulo, valor, sub, cor = '', onClick }: { rotulo: string; valor: number; sub?: string; cor?: string; onClick?: () => void }) {
  return (
    <button className="cartao p-3 text-left" onClick={onClick} disabled={!onClick}>
      <p className="text-xs text-stone-500">{rotulo}</p>
      <p className={'text-lg font-bold ' + cor}>{brl(valor)}</p>
      {sub && <p className="text-xs text-stone-500">{sub}</p>}
    </button>
  )
}

function soma(l: Titulo[], k: 'valor' | 'saldo') { return l.reduce((s, x) => s + Number(x[k]), 0) }
function somaB(l: Baixa[], k: 'valor' | 'desconto' | 'juros') { return l.reduce((s, x) => s + Number(x[k]), 0) }
