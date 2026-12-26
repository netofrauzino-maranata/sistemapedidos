import { db, formasForaDeVenda, getMeta, setMeta } from './db'
import { supabase } from './supabase'
import type { Pedido, Produto, StatusPedido } from './tipos'

// Margem (lucratividade) = lucro / VENDA. Nunca lucro / custo (isso seria markup).
// Venda aqui já desconta o desconto do pedido, rateado entre os itens, e não inclui frete.

export interface Soma { venda: number; custo: number; semCusto: number; quantidade: number; pedidos: number }
export const somaVazia = (): Soma => ({ venda: 0, custo: 0, semCusto: 0, quantidade: 0, pedidos: 0 })
// semCusto = venda de produto sem custo cadastrado: aparece no total vendido, mas fica fora do lucro e da margem.
export const lucro = (s: Soma) => s.venda - s.semCusto - s.custo
export const margem = (s: Soma): number | null => (s.venda - s.semCusto > 0 ? (lucro(s) / (s.venda - s.semCusto)) * 100 : null)

export interface ItemMargem { pedido: string; cliente: string; produto: string; dia: string; quantidade: number; venda: number; custo: number | null }

export interface CustoHist { produto_id: string; custo: number; desde: string }
export type Historico = Map<string, { custo: number; desde: number }[]> // do mais novo para o mais antigo

export function montarHistorico(linhas: CustoHist[]): Historico {
  const m: Historico = new Map()
  for (const l of linhas) m.set(l.produto_id, [...(m.get(l.produto_id) ?? []), { custo: Number(l.custo), desde: Date.parse(l.desde) }])
  for (const v of m.values()) v.sort((a, b) => b.desde - a.desde)
  return m
}

// Custo médio que valia na data da venda. Sem histórico, usa o custo do cadastro.
export function custoEm(hist: Historico, p: Produto | undefined, quando: string): number | null {
  const h = p && hist.get(p.id)
  const t = Date.parse(quando)
  const c = h?.length ? (h.find((x) => x.desde <= t) ?? h[h.length - 1]).custo : Number(p?.preco_custo ?? 0)
  return h?.length || c > 0 ? c : null // médio zero existe: estoque só de bonificação
}

// Histórico do custo médio (só o gestor lê). Sem internet usa a última cópia; se a tabela ainda não existe no banco, segue sem histórico.
export async function carregarHistorico(): Promise<Historico> {
  const linhas: CustoHist[] = []
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from('produto_custos').select('produto_id, custo, desde').order('desde').order('id').range(de, de + 999)
    if (error) return montarHistorico(JSON.parse((await getMeta('produto_custos')) ?? '[]') as CustoHist[])
    linhas.push(...((data ?? []) as CustoHist[]))
    if (!data || data.length < 1000) break
  }
  await setMeta('produto_custos', JSON.stringify(linhas))
  return montarHistorico(linhas)
}

const VALIDOS: StatusPedido[] = ['pendente', 'confirmado', 'faturado', 'entregue']
export const diaDe = (s: string) => new Date(s).toLocaleDateString('en-CA')

export function itensDe(pedidos: Pedido[], produtos: Map<string, Produto>, hist: Historico): ItemMargem[] {
  return pedidos.flatMap((p) => {
    const bruto = p.itens.reduce((s, i) => s + Number(i.total), 0)
    const fator = bruto > 0 ? 1 - Number(p.desconto ?? 0) / bruto : 1
    return p.itens.map((i) => {
      const c = custoEm(hist, produtos.get(i.produto_id), p.data_pedido)
      return {
        pedido: p.id, cliente: p.cliente_id, produto: i.produto_id, dia: diaDe(p.data_pedido), quantidade: Number(i.quantidade),
        venda: Number(i.total) * fator, custo: c === null ? null : c * Number(i.quantidade),
      }
    })
  })
}

export function agrupar(itens: ItemMargem[], chave: (i: ItemMargem) => string): Map<string, Soma> {
  const m = new Map<string, Soma>()
  const vistos = new Set<string>()
  for (const i of itens) {
    const k = chave(i)
    const s = m.get(k) ?? somaVazia()
    s.venda += i.venda; s.quantidade += i.quantidade
    if (i.custo === null) s.semCusto += i.venda; else s.custo += i.custo
    if (!vistos.has(k + i.pedido)) { vistos.add(k + i.pedido); s.pedidos++ }
    m.set(k, s)
  }
  return m
}
export const somar = (itens: ItemMargem[]) => agrupar(itens, () => '').get('') ?? somaVazia()

// Vendas (sem trocas) e trocas entre duas datas.
export async function lerVendas(ini: string, fim: string, vendedor: string) {
  const fora = await formasForaDeVenda()
  const todos = (await db.pedidos.toArray()).filter((p) => {
    const d = diaDe(p.data_pedido)
    return d >= ini && d <= fim && VALIDOS.includes(p.status) && (!vendedor || p.vendedor_id === vendedor)
  })
  return { vendas: todos.filter((p) => !fora.has(p.forma_pagamento_id ?? '')), trocas: todos.filter((p) => fora.has(p.forma_pagamento_id ?? '')) }
}

// Dia da primeira venda que este aparelho conhece: antes dele não dá para comparar períodos.
export async function primeiraVenda(): Promise<string | null> {
  const { vendas } = await lerVendas('0000-01-01', '9999-12-31', '')
  return vendas.reduce<string | null>((m, p) => { const d = diaDe(p.data_pedido); return m && m <= d ? m : d }, null)
}

// ---------- datas ----------
export const doDia = (d: string) => new Date(d + 'T12:00:00')
const iso = (d: Date) => d.toLocaleDateString('en-CA')
export function somaDias(d: string, n: number) { const x = doDia(d); x.setDate(x.getDate() + n); return iso(x) }

// Período de comparação: começando no dia 1, os mesmos dias do mês anterior; senão, a mesma quantidade de dias logo antes.
export function periodoAnterior(ini: string, fim: string): [string, string] {
  if (ini.endsWith('-01') && ini.slice(0, 7) === fim.slice(0, 7)) {
    const a = doDia(ini), f = doDia(fim)
    const fimDoMes = new Date(f.getFullYear(), f.getMonth() + 1, 0).getDate() === f.getDate()
    const ultimo = new Date(a.getFullYear(), a.getMonth(), 0).getDate()
    return [iso(new Date(a.getFullYear(), a.getMonth() - 1, 1, 12)), iso(new Date(a.getFullYear(), a.getMonth() - 1, fimDoMes ? ultimo : Math.min(f.getDate(), ultimo), 12))]
  }
  const dias = Math.round((doDia(fim).getTime() - doDia(ini).getTime()) / 864e5) + 1
  return [somaDias(ini, -dias), somaDias(ini, -1)]
}

export type Agrupamento = 'dia' | 'semana' | 'mes'
export function chaveTempo(dia: string, por: Agrupamento) {
  if (por === 'dia') return dia
  if (por === 'mes') return dia.slice(0, 7) + '-01'
  return somaDias(dia, -((doDia(dia).getDay() + 6) % 7)) // segunda-feira da semana
}
// Todas as datas entre a primeira e a última venda, inclusive as sem venda, para o eixo não mentir.
export function eixoTempo(chaves: string[], por: Agrupamento): string[] {
  if (!chaves.length) return []
  const ord = [...chaves].sort()
  const r: string[] = []
  for (let d = ord[0]; d <= ord[ord.length - 1];) {
    r.push(d)
    if (por === 'mes') { const x = doDia(d); d = iso(new Date(x.getFullYear(), x.getMonth() + 1, 1, 12)) } else d = somaDias(d, por === 'dia' ? 1 : 7)
  }
  return r
}

export const EPOCAS = ['Dias 1 a 10', 'Dias 11 a 20', 'Dia 21 ao fim']
export const epocaDe = (dia: string) => EPOCAS[Math.min(2, Math.floor((Number(dia.slice(8)) - 1) / 10))]
