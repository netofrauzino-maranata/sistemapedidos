import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { pct } from '../components/grafico'
import { GraficoVendas, type Coluna } from '../components/GraficoVendas'
import { Aviso, Campo, CampoPreco, Folha, Icone } from '../components/ui'
import { useAuth } from '../lib/auth'
import { db, getMeta, setMeta } from '../lib/db'
import { brl, data, hojeISO, num } from '../lib/formato'
import { carregarHistorico, chaveTempo, doDia, eixoTempo, itensDe, lerVendas, somaDias, type Agrupamento, type Historico } from '../lib/margem'
import { acabando, avaliarMeta, montarPainel, type Meta } from '../lib/painel'
import { supabase } from '../lib/supabase'

// Topo do Relatório de vendas: quanto vendeu, quanto sobrou, se precisa vender mais e o que fazer.
// Lucro, margem e meta só aparecem para o gestor. Contas em lib/painel.ts.

const curta = (d: string) => data(d).slice(0, 5)
const nomeMes = (mes: string) => doDia(mes).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
const maiuscula = (s: string) => s[0].toUpperCase() + s.slice(1)
const SEM_META: Meta = { meta: null, despesas: null }

// ---------- meta do mês ----------
type Metas = Record<string, Meta>
async function lerMetas(): Promise<Metas> {
  const { data: d, error } = await supabase.from('metas_mes').select('mes, meta, despesas')
  if (error) return JSON.parse((await getMeta('metas_mes')) ?? '{}') as Metas // sem internet: última cópia
  const m: Metas = Object.fromEntries((d ?? []).map((x) => [x.mes as string, { meta: x.meta === null ? null : Number(x.meta), despesas: x.despesas === null ? null : Number(x.despesas) }]))
  await setMeta('metas_mes', JSON.stringify(m))
  return m
}

function FolhaMeta({ aberta, onFechar, mesInicial, metas, onSalvo }: { aberta: boolean; onFechar: () => void; mesInicial: string; metas: Metas; onSalvo: () => Promise<void> }) {
  const [mes, setMes] = useState(mesInicial)
  const [novo, setNovo] = useState<Meta | null>(null) // null = nada digitado ainda neste mês
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const v = novo ?? metas[mes] ?? SEM_META
  function andar(n: number) { const d = doDia(mes); setMes(new Date(d.getFullYear(), d.getMonth() + n, 1, 12).toLocaleDateString('en-CA')); setNovo(null); setErro('') }
  async function salvar() {
    setErro(''); setSalvando(true)
    const { error } = await supabase.from('metas_mes').upsert({ mes, meta: v.meta || null, despesas: v.despesas || null })
    setSalvando(false)
    if (error) return setErro(navigator.onLine ? error.message : 'Sem internet. Conecte para salvar a meta.')
    await onSalvo(); setNovo(null); onFechar()
  }
  return (
    <Folha aberta={aberta} onFechar={onFechar} titulo="Meta do mês">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <button type="button" className="btn-secundario px-3" aria-label="Mês anterior" onClick={() => andar(-1)}><Icone nome="voltar" /></button>
          <b>{maiuscula(nomeMes(mes))}</b>
          <button type="button" className="btn-secundario px-3" aria-label="Próximo mês" onClick={() => andar(1)}><Icone nome="voltar" className="h-5 w-5 rotate-180" /></button>
        </div>
        <div key={mes} className="space-y-3">
          <Campo rotulo="Meta de venda (R$)"><CampoPreco valor={v.meta} onChange={(x) => setNovo({ ...v, meta: x })} /></Campo>
          <Campo rotulo="Despesas do mês (R$), se quiser" dica="Aluguel, salários, combustível... Com elas o app mostra quanto precisa vender para empatar."><CampoPreco valor={v.despesas} onChange={(x) => setNovo({ ...v, despesas: x })} /></Campo>
        </div>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <button type="button" className="btn-primario w-full" disabled={salvando || !novo} onClick={() => void salvar()}>{salvando ? 'Salvando...' : 'Salvar'}</button>
      </div>
    </Folha>
  )
}

function Alvo({ nome, a, fechado }: { nome: string; a: NonNullable<ReturnType<typeof avaliarMeta>['meta']>; fechado: boolean }) {
  const [texto, cor] = a.falta === 0 ? ['Batida', 'text-emerald-700'] : fechado ? ['Não bateu', 'text-red-700']
    : a.chega === null ? ['Em andamento', 'text-stone-600'] : a.chega ? ['No ritmo, você chega', 'text-emerald-700'] : ['Precisa vender mais', 'text-red-700']
  return (
    <div className="text-sm">
      <div className="flex flex-wrap justify-between gap-x-3"><span className="font-semibold">{nome}: {brl(a.valor)}</span><b className={cor}>{texto}</b></div>
      <span className="my-1 block h-2 overflow-hidden rounded-full bg-marca-100"><span className="block h-full bg-marca-700" style={{ width: `${a.feito}%` }} /></span>
      <p className="text-xs text-stone-600">{pct(a.feito)} feito{a.falta > 0 && <> · faltam <b>{brl(a.falta)}</b></>}{!fechado && a.porDia !== null && <> · <b>{brl(a.porDia)}</b> por dia útil até o fim do mês</>}</p>
    </div>
  )
}

const Numero = ({ nome, valor }: { nome: string; valor: string }) => <div><dt className="text-xs text-stone-500">{nome}</dt><dd className="font-bold">{valor}</dd></div>
const Secao = ({ titulo, children }: { titulo: string; children: ReactNode }) => <section className="cartao"><h2 className="mb-2 font-bold">{titulo}</h2>{children}</section>

export function PainelVendas({ ini, fim, vendedor }: { ini: string; fim: string; vendedor: string }) {
  const { gestor, perfil } = useAuth()
  const hoje = hojeISO()
  const [hist, setHist] = useState<Historico | null>(null)
  const [metas, setMetas] = useState<Metas>({})
  const [editando, setEditando] = useState(false)
  const quem = gestor ? vendedor : perfil?.id ?? '-'
  useEffect(() => {
    if (!gestor) return
    void carregarHistorico().then(setHist)
    void lerMetas().then(setMetas)
  }, [gestor])

  const d = useLiveQuery(async () => {
    if (gestor && !hist) return undefined
    const [{ vendas: todas }, prods, estoque, clientes] = await Promise.all([lerVendas('0000-01-01', '9999-12-31', quem), db.produtos.toArray(), db.estoque.toArray(), db.clientes.toArray()])
    const produtos = new Map(prods.map((p) => [p.id, p]))
    const itens = itensDe(todas, produtos, hist ?? new Map())
    const p = montarPainel({ todas, itens, ini, fim, hoje })
    const carteira = clientes.filter((c) => c.ativo && c.eh_cliente !== false && (!quem || c.vendedor_id === quem))
    const compraram = new Set(p.vendas.map((v) => v.cliente_id))
    return {
      p, produtos, carteira: carteira.length, semCompra: carteira.filter((c) => !compraram.has(c.id)).length,
      acabando: gestor && !vendedor && fim >= hoje ? acabando(itens, new Map(estoque.map((e) => [e.produto_id, e])), p.primeira, hoje) : [],
    }
  }, [ini, fim, quem, vendedor, hoje, gestor, hist])

  if (!d) return <p className="cartao p-6 text-center text-sm text-stone-500">Calculando...</p>
  const { p } = d
  if (!p.vendas.length) return <p className="cartao p-6 text-center text-sm text-stone-500">Sem vendas no período.</p>

  const varia = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : null)
  const seta = (v: number) => <b className={v >= 0 ? 'text-emerald-700' : 'text-red-700'}>{v >= 0 ? '▲' : '▼'} {pct(Math.abs(v))}</b>
  const contra = p.anterior && varia(p.vendido, p.anterior.total)
  const ritmo = p.ritmo && varia(p.ritmo.atual, p.ritmo.anterior)
  const dadosNoMeio = p.primeira && p.primeira > ini && ini.slice(0, 4) >= p.primeira.slice(0, 4)

  // ---------- meta: mês aberto (com projeção) ou mês já fechado ----------
  const mes = ini.slice(0, 7) + '-01'
  const mesFechado = ini === mes && fim < hoje && fim.slice(0, 7) === ini.slice(0, 7) && somaDias(fim, 1).endsWith('-01')
  const mesAlvo = p.projecao ?? (mesFechado ? { vendido: p.vendido, fecha: p.vendido, uteis: 0, base: 0, de: ini } : null)
  const meta = metas[mes] ?? SEM_META
  const alvo = mesAlvo && avaliarMeta(meta, mesAlvo, p.margem)

  // ---------- gráfico ----------
  const eixo = eixoTempo([...p.porDia.keys()], 'dia')
  const por: Agrupamento = eixo.length <= 45 ? 'dia' : eixo.length <= 200 ? 'semana' : 'mes'
  const grupos = new Map<string, { total: number; pedidos: number }>()
  for (const [dia, x] of p.porDia) { const k = chaveTempo(dia, por), g = grupos.get(k) ?? { total: 0, pedidos: 0 }; g.total += x.total; g.pedidos += x.pedidos; grupos.set(k, g) }
  const colunas: Coluna[] = eixoTempo([...grupos.keys()], por).map((c) => {
    const g = grupos.get(c) ?? { total: 0, pedidos: 0 }
    return {
      chave: c, valor: g.total, detalhe: g.pedidos ? `${g.pedidos} pedido(s) · ticket médio ${brl(g.total / g.pedidos)}` : 'Sem vendas',
      rotulo: por === 'mes' ? doDia(c).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') : curta(c),
      completo: por === 'mes' ? maiuscula(nomeMes(c)) : por === 'semana' ? `${curta(c)} a ${curta(somaDias(c, 6))}` : `${curta(c)}, ${doDia(c).toLocaleDateString('pt-BR', { weekday: 'long' })}`,
    }
  })
  const mediaColuna = p.vendido / grupos.size
  const nomeMedia = { dia: 'Média por dia com venda', semana: 'Média por semana com venda', mes: 'Média por mês com venda' }[por]

  // ---------- dia da semana ----------
  const ordem = [...p.diasSemana].sort((a, b) => b.total - a.total)
  const maiorDia = ordem[0].total
  const uteis = p.diasSemana.filter((x) => x.indice < 5 && x.dias >= 2).sort((a, b) => b.media - a.media)
  const forte = uteis[0], fraco = uteis[uteis.length - 1]

  // ---------- o que fazer ----------
  const acoes: { chave: string; titulo: string; texto: ReactNode; para?: string }[] = []
  if (d.acabando.length) acoes.push({
    chave: 'estoque', para: '/relatorios?r=compra', titulo: `Reponha ${d.acabando.length === 1 ? '1 campeão de venda' : `${d.acabando.length} campeões de venda`}`,
    texto: <>No ritmo atual acabam em até 7 dias: {d.acabando.slice(0, 3).map((x) => `${d.produtos.get(x.id)?.nome ?? 'Produto'} (${x.saldo <= 0 ? 'zerado' : `${num(x.saldo)} no estoque, ${x.dias < 1 ? 'menos de 1 dia' : `${Math.floor(x.dias)} dia(s)`}`})`).join('; ')}{d.acabando.length > 3 && ` e mais ${d.acabando.length - 3}`}.</>,
  })
  if (d.semCompra > 0) acoes.push({
    chave: 'clientes', para: '/relatorios?r=positivacao', titulo: `Visite quem não comprou: ${d.semCompra} de ${d.carteira} clientes`,
    texto: <>Cada 10 que comprarem um pedido médio somam cerca de <b>{brl(p.ticket * 10)}</b>.</>,
  })
  if (forte && fraco && forte !== fraco && fraco.media < forte.media * 0.7) acoes.push({
    chave: 'semana', titulo: `Reforce a ${fraco.nome}`,
    texto: <>É o dia útil mais fraco: {brl(fraco.media)} por dia com venda, contra {brl(forte.media)} na {forte.nome}.</>,
  })
  if (gestor && p.margem !== null) acoes.push({
    chave: 'margem', para: '/relatorios?r=margem', titulo: 'Cuide da margem antes de dar desconto',
    texto: <>Cada 1 ponto de margem vale <b>{brl(p.vendido / 100)}</b> de lucro nesta venda. Veja quais produtos puxam para baixo.</>,
  })

  return (
    <div className="space-y-3">
      <section className="cartao">
        <p className="text-sm text-stone-600">Vendido de {curta(ini)} a {curta(fim)}</p>
        <p className="text-4xl font-extrabold tracking-tight">{brl(p.vendido)}</p>
        {contra !== null && p.anterior && <p className="mt-1 text-sm">{seta(contra)} <span className="text-stone-500">contra {curta(p.anterior.ini)} a {curta(p.anterior.fim)} ({brl(p.anterior.total)})</span></p>}
        {ritmo !== null && p.ritmo && <p className="mt-1 text-sm">{seta(ritmo)} <span className="text-stone-500">nos últimos 7 dias ({brl(p.ritmo.atual)}) contra os 7 anteriores ({brl(p.ritmo.anterior)})</span></p>}
        <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-stone-100 pt-3">
          {gestor && <><Numero nome="Lucro bruto" valor={brl(p.lucro)} /><Numero nome="Margem (lucro ÷ venda)" valor={pct(p.margem)} /></>}
          <Numero nome="Pedidos" valor={num(p.vendas.length)} /><Numero nome="Ticket médio" valor={brl(p.ticket)} />
          <Numero nome="Clientes que compraram" valor={num(p.clientes)} /><Numero nome="Volumes" valor={num(p.soma.quantidade)} />
        </dl>
        {gestor && p.soma.semCusto > 0 && <p className="mt-2 text-xs text-amber-800">{brl(p.soma.semCusto)} vendidos sem custo cadastrado ficaram fora do lucro e da margem.</p>}
        {(dadosNoMeio || !p.anterior) && p.primeira && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
            A primeira venda registrada aqui é de {data(p.primeira)}.{dadosNoMeio && ' O período não está completo.'}{!p.anterior && ' Ainda não dá para comparar com o período anterior.'}
          </p>
        )}
      </section>

      {mesAlvo && (
        <Secao titulo={mesFechado ? `Como fechou ${nomeMes(mes)}` : 'Preciso vender mais?'}>
          {!mesFechado && (mesAlvo.fecha !== null ? (
            <div className="mb-3">
              <p className="text-sm text-stone-600">No ritmo atual, o mês fecha perto de</p>
              <p className="text-2xl font-extrabold">{brl(Math.round(mesAlvo.fecha / 100) * 100)}</p>
              {gestor && p.margem !== null && <p className="text-sm text-stone-600">com cerca de <b>{brl(Math.round((mesAlvo.fecha * p.margem) / 10000) * 100)}</b> de lucro bruto</p>}
              <p className="mt-1 text-xs text-stone-500">Estimativa: soma a média de cada dia da semana que falta, medida de {curta(mesAlvo.de)} até ontem ({mesAlvo.base} dias).</p>
            </div>
          ) : <p className="mb-3 text-sm text-stone-600">Ainda há poucos dias de venda para estimar o fechamento do mês.</p>)}
          {gestor && !vendedor && <>
            <div className="space-y-3">
              {alvo?.meta && <Alvo nome="Meta" a={alvo.meta} fechado={mesFechado} />}
              {alvo?.equilibrio && <Alvo nome="Para pagar as despesas" a={alvo.equilibrio} fechado={mesFechado} />}
              {!meta.meta && <p className="text-sm">Sem meta para {nomeMes(mes)}. Preencha para saber quanto falta e quanto vender por dia.</p>}
            </div>
            <button type="button" className="btn-secundario mt-3 w-full" onClick={() => setEditando(true)}><Icone nome="editar" /> {meta.meta ? 'Mudar a meta do mês' : 'Preencher a meta do mês'}</button>
          </>}
        </Secao>
      )}
      {editando && <FolhaMeta aberta onFechar={() => setEditando(false)} mesInicial={mes} metas={metas} onSalvo={async () => setMetas(await lerMetas())} />}

      {!!acoes.length && (
        <section className="cartao p-0">
          <h2 className="px-4 pt-4 font-bold">O que fazer agora</h2>
          <ol className="divide-y divide-stone-100">
            {acoes.map((a, i) => {
              const dentro = <>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-destaque text-xs font-extrabold text-stone-900">{i + 1}</span>
                <span className="min-w-0 flex-1 text-sm"><b className="block">{a.titulo}</b><span className="text-stone-600">{a.texto}</span></span>
                {a.para && <Icone nome="voltar" className="h-4 w-4 shrink-0 rotate-180 text-stone-400" />}
              </>
              return <li key={a.chave}>{a.para ? <Link to={a.para} className="flex items-center gap-3 px-4 py-3">{dentro}</Link> : <div className="flex items-center gap-3 px-4 py-3">{dentro}</div>}</li>
            })}
          </ol>
        </section>
      )}

      <Secao titulo={{ dia: 'Venda por dia', semana: 'Venda por semana', mes: 'Venda por mês' }[por]}>
        <GraficoVendas colunas={colunas} media={mediaColuna} nomeMedia={nomeMedia} />
      </Secao>

      <Secao titulo="Dia da semana que mais vende">
        {ordem[1].total > 0 && <p className="mb-3 text-sm">{maiuscula(ordem[0].nome)} e {ordem[1].nome} fazem <b>{pct(ordem[0].parte + ordem[1].parte)}</b> da venda.</p>}
        <ul className="space-y-3">
          {p.diasSemana.map((x) => (
            <li key={x.nome} className="text-sm">
              <div className="flex justify-between gap-2"><span className="font-semibold">{maiuscula(x.nome)}</span><b>{pct(x.parte)}</b></div>
              <span className="mt-1 block h-2 rounded-r bg-marca-500" style={{ width: `${(x.total / maiorDia) * 100}%` }} />
              <p className="mt-0.5 text-xs text-stone-500">{x.dias ? `${brl(x.total)} · ${x.pedidos} pedido(s) · média ${brl(x.media)} em ${x.dias} dia(s)` : 'Sem vendas'}</p>
            </li>
          ))}
        </ul>
      </Secao>

      {gestor && (
        <div className="grid grid-cols-2 gap-2">
          <Link to="/relatorios?r=margem" className="btn-secundario"><Icone nome="grafico" /> Margem</Link>
          <Link to="/relatorios?r=rankings" className="btn-secundario"><Icone nome="trofeu" /> Top 10</Link>
        </div>
      )}
    </div>
  )
}
