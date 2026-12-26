import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { pct } from '../components/grafico'
import { GraficoMargem, type Ponto } from '../components/GraficoMargem'
import { db } from '../lib/db'
import { brl, data, num } from '../lib/formato'
import { nomeCliente, useEmpresa } from '../lib/hooks'
import {
  agrupar, carregarHistorico, chaveTempo, eixoTempo, EPOCAS, epocaDe, itensDe, lerVendas, lucro, margem, periodoAnterior, primeiraVenda, somaDias, somar,
  type Agrupamento, type Historico, type Soma,
} from '../lib/margem'
import { pdfRelatorio } from '../lib/pdf'
import { BotoesPdf } from './RelatoriosExtras'

// Relatórios só do gestor: margem por data e os três top 10.
// Margem = lucro / venda. Contas em lib/margem.ts.

interface Props { ini: string; fim: string; vendedor: string; periodo: string }

function useMargem({ ini, fim, vendedor }: Props) {
  const [hist, setHist] = useState<Historico | null>(null)
  const [custoHoje, setCustoHoje] = useState(false)
  useEffect(() => { void carregarHistorico().then(setHist) }, [])
  const dados = useLiveQuery(async () => {
    if (!hist) return undefined
    const h: Historico = custoHoje ? new Map() : hist
    const [aIni, aFim] = periodoAnterior(ini, fim)
    const [atual, anterior, primeira, prods, clis] = await Promise.all([
      lerVendas(ini, fim, vendedor), lerVendas(aIni, aFim, vendedor), primeiraVenda(), db.produtos.toArray(), db.clientes.toArray(),
    ])
    const produtos = new Map(prods.map((p) => [p.id, p]))
    const itens = itensDe(atual.vendas, produtos, h)
    return {
      itens, total: somar(itens), anterior: somar(primeira && primeira <= aIni ? itensDe(anterior.vendas, produtos, h) : []),
      trocas: somar(itensDe(atual.trocas, produtos, h)), produtos, clientes: new Map(clis.map((c) => [c.id, c])),
    }
  }, [ini, fim, vendedor, hist, custoHoje])
  return { dados, custoHoje, setCustoHoje, mudouCusto: [...(hist ?? [])].some(([id, v]) => v.some((x) => x.custo !== Number(dados?.produtos.get(id)?.preco_custo ?? x.custo))) }
}

function Escolha<T extends string>({ valor, opcoes, on }: { valor: T; opcoes: (readonly [T, string])[]; on: (v: T) => void }) {
  return (
    <div className="flex overflow-hidden rounded-xl ring-1 ring-stone-300">
      {opcoes.map(([k, n]) => (
        <button key={k} type="button" aria-pressed={valor === k} onClick={() => on(k)} className={'flex-1 px-1 py-2 text-sm font-bold ' + (valor === k ? 'bg-marca-700 text-white' : 'bg-white text-stone-600')}>{n}</button>
      ))}
    </div>
  )
}

function SemCusto({ itens, produtos }: { itens: { produto: string; custo: number | null }[]; produtos: Map<string, { nome: string }> }) {
  const ids = [...new Set(itens.filter((i) => i.custo === null).map((i) => i.produto))]
  if (!ids.length) return null
  return (
    <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
      <p>{ids.length} produto(s) sem custo cadastrado ficaram fora da margem. Toque para preencher:</p>
      {ids.map((id) => <Link key={id} to={`/produtos/${id}`} className="mr-3 font-bold underline">{produtos.get(id)?.nome ?? 'Produto'}</Link>)}
    </div>
  )
}

const Aviso = ({ children }: { children: ReactNode }) => <p className="cartao p-6 text-center text-sm text-stone-500">{children}</p>
const pontos = (v: number) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(1).replace('.', ',')} pontos`

// ---------- Margem ----------
export function RelMargem(p: Props) {
  const empresa = useEmpresa()
  const { dados, custoHoje, setCustoHoje, mudouCusto } = useMargem(p)
  const [porEscolhido, setPor] = useState<Agrupamento | null>(null)
  const [tabela, setTabela] = useState(false)
  if (!dados) return <Aviso>Calculando...</Aviso>
  const { itens, total, anterior, trocas, produtos } = dados
  const m = margem(total)
  if (m === null) return <><SemCusto itens={itens} produtos={produtos} /><Aviso>Sem vendas com custo no período.</Aviso></>

  const dias = agrupar(itens, (i) => i.dia)
  const eixoDias = eixoTempo([...dias.keys()], 'dia')
  const por = porEscolhido ?? (eixoDias.length <= 45 ? 'dia' : eixoDias.length <= 200 ? 'semana' : 'mes')
  const grupos = agrupar(itens, (i) => chaveTempo(i.dia, por))
  const nomeTempo = (c: string) => {
    const d = new Date(c + 'T12:00:00')
    if (por === 'mes') return d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
    if (por === 'semana') return `Semana de ${data(c).slice(0, 5)} a ${data(somaDias(c, 6)).slice(0, 5)}`
    return `${data(c)} (${d.toLocaleDateString('pt-BR', { weekday: 'long' })})`
  }
  const serie: Ponto[] = eixoTempo([...grupos.keys()], por).map((c) => ({
    chave: c, soma: grupos.get(c) ?? null, completo: nomeTempo(c),
    rotulo: por === 'mes' ? new Date(c + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') : data(c).slice(0, 5),
  }))

  const mAnt = margem(anterior)
  const [aIni, aFim] = periodoAnterior(p.ini, p.fim)
  const epocas = agrupar(itens, (i) => epocaDe(i.dia))

  // Melhor e pior dia: dia de venda muito pequena distorce, então fica de fora (menos de 1/4 da média diária).
  const relevantes = [...dias].filter(([, s]) => margem(s) !== null && s.venda >= total.venda / dias.size / 4).sort((a, b) => margem(b[1])! - margem(a[1])!)
  const melhor = relevantes[0], pior = relevantes[relevantes.length - 1]

  // Produtos abaixo da média, pelo tamanho do efeito: quanto a mais teriam lucrado se estivessem na média.
  const puxam = [...agrupar(itens, (i) => i.produto)].map(([id, s]) => ({ id, s, m: margem(s), falta: (m / 100) * (s.venda - s.semCusto) - lucro(s) }))
    .filter((x) => x.m !== null && x.falta > 0.5).sort((a, b) => b.falta - a.falta).slice(0, 5)

  const linhaTempo = serie.filter((x) => x.soma)
  const gerar = () => pdfRelatorio({
    empresa, titulo: 'Margem e lucratividade', subtitulo: p.periodo,
    cabecalho: [{ dia: 'Dia', semana: 'Semana', mes: 'Mês' }[por], 'Vendas', 'Vendido', 'Custo', 'Lucro', 'Margem'],
    linhas: linhaTempo.map((x) => [x.completo, String(x.soma!.pedidos), brl(x.soma!.venda), brl(x.soma!.custo), brl(lucro(x.soma!)), pct(margem(x.soma!))]),
    direita: [1, 2, 3, 4, 5], larguras: { 1: 16, 2: 28, 3: 28, 4: 28, 5: 18 },
    totais: [['Vendido', brl(total.venda)], ['Custo', brl(total.custo)], ['Lucro bruto', brl(lucro(total))], ['Margem', pct(m)]],
    nota: 'Margem = lucro dividido pela venda. Custo médio da data da venda. Venda já com os descontos e sem frete. Trocas, orçamentos e cancelados não entram. Lucro bruto: ainda não desconta despesas e impostos.'
      + (total.semCusto > 0 ? ` ${brl(total.semCusto)} vendidos sem custo cadastrado ficaram fora da margem.` : ''),
  })

  return (
    <div className="space-y-3">
      <SemCusto itens={itens} produtos={produtos} />
      <section className="cartao">
        <p className="text-sm text-stone-600">Margem do período</p>
        <p className="text-5xl font-extrabold">{pct(m)}</p>
        <p className="mt-1 text-sm text-stone-600">De cada R$ 100 vendidos, sobram {brl(m)}.</p>
        {mAnt !== null && <p className="mt-1 text-sm"><b className={m >= mAnt ? 'text-emerald-700' : 'text-red-700'}>{m >= mAnt ? '▲' : '▼'} {pontos(m - mAnt)}</b> <span className="text-stone-500">contra {data(aIni).slice(0, 5)} a {data(aFim).slice(0, 5)} ({pct(mAnt)})</span></p>}
        <dl className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-2 border-t border-stone-100 pt-3">
          {([['Vendido', total.venda], ['Custo', total.custo], ['Lucro bruto', lucro(total)]] as const).map(([n, v]) => (
            <div key={n}><dt className="text-xs text-stone-500">{n}</dt><dd className="text-sm font-bold">{brl(v)}</dd></div>
          ))}
        </dl>
      </section>

      <Escolha valor={por} opcoes={[['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês']]} on={setPor} />
      <section className="cartao">
        <GraficoMargem pontos={serie} media={m} />
        <button className="mt-3 text-sm font-bold text-marca-700 underline" aria-expanded={tabela} onClick={() => setTabela(!tabela)}>{tabela ? 'Esconder os números' : 'Ver os números em lista'}</button>
        {tabela && (
          <ul className="mt-2 divide-y divide-stone-100">
            {[...linhaTempo].reverse().map((x) => (
              <li key={x.chave} className="flex items-center gap-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{x.completo}</p>
                  <p className="text-xs text-stone-500">Vendeu {brl(x.soma!.venda)} · custo {brl(x.soma!.custo)} · lucro {brl(lucro(x.soma!))}</p>
                </div>
                <b>{pct(margem(x.soma!))}</b>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="cartao">
        <h2 className="font-bold">Margem por época do mês</h2>
        <ul className="mt-2 space-y-3">
          {EPOCAS.map((e) => {
            const s: Soma | undefined = epocas.get(e)
            const me = s ? margem(s) : null
            return (
              <li key={e} className="text-sm">
                <div className="flex justify-between gap-2"><span className="font-semibold">{e}</span><b>{me === null ? 'sem venda' : pct(me)}</b></div>
                <span className="mt-1 block h-2 rounded-r bg-marca-500" style={{ width: `${Math.max(0, Math.min(100, me ?? 0))}%` }} />
                {s && me !== null && <p className="mt-0.5 text-xs text-stone-500">Vendeu {brl(s.venda)} · lucro {brl(lucro(s))} · {pontos(me - m)} da média</p>}
              </li>
            )
          })}
        </ul>
        {melhor && pior && melhor !== pior && (
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-stone-100 pt-3 text-sm">
            {([['Melhor dia', melhor], ['Pior dia', pior]] as const).map(([n, [d, s]]) => (
              <div key={n}><p className="text-xs text-stone-500">{n}</p><p className="font-bold">{data(d).slice(0, 5)} · {pct(margem(s))}</p><p className="text-xs text-stone-500">vendeu {brl(s.venda)}</p></div>
            ))}
          </div>
        )}
      </section>

      {!!puxam.length && (
        <section className="cartao p-0">
          <div className="px-4 pt-4">
            <h2 className="font-bold">O que mais puxa a margem para baixo</h2>
            <p className="text-xs text-stone-500">Produtos abaixo da média de {pct(m)}. O valor é o que faltou de lucro para chegarem nela.</p>
          </div>
          <ul className="mt-1 divide-y divide-stone-100">
            {puxam.map((x) => (
              <li key={x.id}>
                <Link to={`/produtos/${x.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{produtos.get(x.id)?.nome ?? 'Produto'}</p>
                    <p className="text-xs text-stone-500">margem {pct(x.m)} · vendeu {brl(x.s.venda)}</p>
                  </div>
                  <b className="text-red-700">-{brl(x.falta)}</b>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {trocas.pedidos > 0 && (
        <p className="cartao text-sm">Trocas no período: <b>{trocas.pedidos}</b>, com {brl(trocas.custo)} de custo. Não entram na margem acima; descontando esse custo, ela seria <b>{pct(((lucro(total) - trocas.custo) / (total.venda - total.semCusto)) * 100)}</b>.</p>
      )}
      {mudouCusto && <label className="flex items-center gap-2 px-1 text-sm"><input type="checkbox" checked={custoHoje} onChange={(e) => setCustoHoje(e.target.checked)} /> Calcular com o último custo do cadastro, em vez do custo médio da data da venda</label>}
      <BotoesPdf gerar={gerar} arquivo={`margem-${p.ini}-a-${p.fim}.pdf`} />
      <p className="text-center text-xs text-stone-500">Lucro bruto: venda (com desconto, sem frete) menos o custo médio da mercadoria na data da venda. Despesas e impostos não entram.</p>
    </div>
  )
}

// ---------- Top 10 ----------
type Aba = 'vendidos' | 'lucrativos' | 'clientes'
interface Posicao { id: string; nome: string; s: Soma }

export function RelRankings(p: Props) {
  const empresa = useEmpresa()
  const { dados } = useMargem(p)
  const [aba, setAba] = useState<Aba>('vendidos')
  const [medida, setMedida] = useState<'quantidade' | 'valor'>('quantidade')
  const [lucroPor, setLucroPor] = useState<'margem' | 'reais'>('margem')
  if (!dados) return <Aviso>Calculando...</Aviso>
  const { itens, total, produtos, clientes } = dados

  const prods: Posicao[] = [...agrupar(itens, (i) => i.produto)].map(([id, s]) => ({ id, s, nome: produtos.get(id)?.nome ?? 'Produto' }))
  const clis: Posicao[] = [...agrupar(itens, (i) => i.cliente)].map(([id, s]) => ({ id, s, nome: nomeCliente(clientes.get(id)) }))
  const valorDe = (s: Soma) => aba === 'clientes' ? s.venda : aba === 'vendidos' ? (medida === 'quantidade' ? s.quantidade : s.venda) : lucroPor === 'margem' ? margem(s) ?? -Infinity : lucro(s)
  const ordenar = (l: Posicao[], v: (s: Soma) => number) => [...l].sort((a, b) => v(b.s) - v(a.s) || b.s.venda - a.s.venda)
  const base = aba === 'clientes' ? clis : aba === 'lucrativos' ? prods.filter((x) => margem(x.s) !== null) : prods
  const top = ordenar(base, valorDe).slice(0, 10)
  const maior = Math.max(...top.map((x) => valorDe(x.s)), 0)
  // posição em que o produto aparece em lucro (R$), para comparar com a de venda
  const posLucro = new Map(ordenar(prods.filter((x) => margem(x.s) !== null), lucro).map((x, i) => [x.id, i + 1]))
  const un = (id: string) => (produtos.get(id)?.unidade ?? '').toLowerCase()
  const parte = (v: number) => pct(total.venda ? (v / total.venda) * 100 : 0)
  const somaTop = top.reduce((s, x) => s + x.s.venda, 0)

  const principal = (x: Posicao) => aba === 'clientes' ? brl(x.s.venda) : aba === 'vendidos' ? (medida === 'quantidade' ? `${num(x.s.quantidade)} ${un(x.id)}` : brl(x.s.venda)) : lucroPor === 'margem' ? pct(margem(x.s)) : brl(lucro(x.s))
  const apoio = (x: Posicao) => {
    const mg = `margem ${pct(margem(x.s))}`, lu = `lucro ${brl(lucro(x.s))}`
    if (aba === 'clientes') return `${parte(x.s.venda)} da venda · ${x.s.pedidos} pedido(s) · ${lu} · ${mg}`
    if (aba === 'vendidos') return [medida === 'quantidade' ? brl(x.s.venda) : `${num(x.s.quantidade)} ${un(x.id)}`, mg, posLucro.has(x.id) ? `${posLucro.get(x.id)}º em lucro` : ''].filter(Boolean).join(' · ')
    return `${lucroPor === 'margem' ? lu : mg} · vendeu ${num(x.s.quantidade)} ${un(x.id)} (${brl(x.s.venda)})`
  }
  const titulo = aba === 'clientes' ? 'Top 10 clientes' : aba === 'vendidos' ? `Top 10 mais vendidos (${medida === 'quantidade' ? 'quantidade' : 'valor'})` : `Top 10 mais lucrativos (${lucroPor === 'margem' ? 'margem' : 'lucro em R$'})`

  const gerar = () => pdfRelatorio({
    empresa, titulo, subtitulo: p.periodo,
    cabecalho: ['', aba === 'clientes' ? 'Cliente' : 'Produto', aba === 'clientes' ? 'Pedidos' : 'Qtd', 'Vendido', '% venda', 'Lucro', 'Margem'],
    linhas: top.map((x, i) => [`${i + 1}º`, x.nome, aba === 'clientes' ? String(x.s.pedidos) : num(x.s.quantidade), brl(x.s.venda), parte(x.s.venda), brl(lucro(x.s)), pct(margem(x.s))]),
    direita: [2, 3, 4, 5, 6], larguras: { 0: 10, 2: 17, 3: 26, 4: 18, 5: 26, 6: 18 },
    totais: [['Os 10 somam', brl(somaTop)], ['Parte da venda', parte(somaTop)], ['Venda total', brl(total.venda)]],
    nota: 'Margem = lucro dividido pela venda. Venda com os descontos e sem frete. Trocas, orçamentos e cancelados não entram.',
  })

  return (
    <div className="space-y-3">
      <Escolha valor={aba} opcoes={[['vendidos', 'Vendidos'], ['lucrativos', 'Lucrativos'], ['clientes', 'Clientes']]} on={setAba} />
      {aba === 'vendidos' && <Escolha valor={medida} opcoes={[['quantidade', 'Por quantidade'], ['valor', 'Por valor']]} on={setMedida} />}
      {aba === 'lucrativos' && <Escolha valor={lucroPor} opcoes={[['margem', 'Por margem (%)'], ['reais', 'Por lucro (R$)']]} on={setLucroPor} />}
      {aba === 'lucrativos' && <SemCusto itens={itens} produtos={produtos} />}
      {!top.length ? <Aviso>Sem vendas no período.</Aviso> : <>
        <section className="cartao p-0">
          <div className="px-4 pt-4">
            <h2 className="font-bold">{titulo}</h2>
            <p className="text-sm text-stone-600">Estes {top.length} são <b>{parte(somaTop)}</b> da venda do período ({brl(somaTop)}).</p>
          </div>
          <ol className="mt-1 divide-y divide-stone-100">
            {top.map((x, i) => (
              <li key={x.id}>
                <Link to={aba === 'clientes' ? `/clientes/${x.id}` : `/produtos/${x.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className={'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ' + (i < 3 ? 'bg-destaque text-stone-900' : 'bg-stone-100 text-stone-600')}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2"><p className="min-w-0 flex-1 truncate font-semibold">{x.nome}</p><b className="shrink-0">{principal(x)}</b></div>
                    <span className="my-1 block h-2 rounded-r bg-marca-500" style={{ width: maior > 0 ? `${Math.max(0, valorDe(x.s) / maior) * 100}%` : 0 }} />
                    <p className="text-xs text-stone-500">{apoio(x)}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ol>
        </section>
        <BotoesPdf gerar={gerar} arquivo={`top-10-${aba}-${p.ini}-a-${p.fim}.pdf`} />
      </>}
    </div>
  )
}
