import { agrupar, diaDe, doDia, lucro, margem, periodoAnterior, somaDias, somar, type ItemMargem } from './margem'
import type { EstoqueProduto, Pedido } from './tipos'

// Contas do painel do Relatório de vendas. Funções puras: recebem tudo pronto e não leem o banco.

export const DIAS_SEMANA = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']
const semana = (dia: string) => (doDia(dia).getDay() + 6) % 7 // 0 = segunda
const total = (l: Pedido[]) => l.reduce((s, p) => s + p.total, 0)
const fimDoMes = (dia: string) => { const d = doDia(dia); return new Date(d.getFullYear(), d.getMonth() + 1, 0, 12).toLocaleDateString('en-CA') }
function listaDias(de: string, ate: string) { const r: string[] = []; for (let d = de; d <= ate; d = somaDias(d, 1)) r.push(d); return r }

export interface DiaSemana { indice: number; nome: string; total: number; pedidos: number; dias: number; media: number; parte: number }
export interface Meta { meta: number | null; despesas: number | null }

export function montarPainel({ todas, itens, ini, fim, hoje }: { todas: Pedido[]; itens: ItemMargem[]; ini: string; fim: string; hoje: string }) {
  const dia = new Map(todas.map((p) => [p.id, diaDe(p.data_pedido)]))
  const entre = (a: string, b: string) => todas.filter((p) => dia.get(p.id)! >= a && dia.get(p.id)! <= b)
  const primeira = [...dia.values()].sort()[0] as string | undefined
  const vendas = entre(ini, fim)
  const soma = somar(itens.filter((i) => i.dia >= ini && i.dia <= fim))
  const vendido = total(vendas)

  const porDia = new Map<string, { total: number; pedidos: number }>()
  for (const p of vendas) {
    const d = porDia.get(dia.get(p.id)!) ?? { total: 0, pedidos: 0 }
    d.total += p.total; d.pedidos++; porDia.set(dia.get(p.id)!, d)
  }

  // Comparação só quando o período anterior está inteiro nos dados.
  const [aIni, aFim] = periodoAnterior(ini, fim)
  const anterior = primeira && primeira <= aIni ? { ini: aIni, fim: aFim, total: total(entre(aIni, aFim)) } : null

  // Ritmo: últimos 7 dias contra os 7 anteriores (até hoje, se o período ainda não acabou).
  const ate = fim < hoje ? fim : hoje
  const r = [somaDias(ate, -6), somaDias(ate, -13), somaDias(ate, -7)]
  const ritmo = primeira && primeira <= r[1] ? { ini: r[0], fim: ate, atual: total(entre(r[0], ate)), antIni: r[1], antFim: r[2], anterior: total(entre(r[1], r[2])) } : null

  const diasSemana: DiaSemana[] = DIAS_SEMANA.map((nome, indice) => {
    const ds = [...porDia].filter(([d]) => semana(d) === indice)
    const t = ds.reduce((s, [, x]) => s + x.total, 0)
    return { indice, nome, total: t, pedidos: ds.reduce((s, [, x]) => s + x.pedidos, 0), dias: ds.length, media: ds.length ? t / ds.length : 0, parte: vendido ? (t / vendido) * 100 : 0 }
  })

  return {
    vendas, vendido, soma, lucro: lucro(soma), margem: margem(soma), primeira, anterior, ritmo, porDia, diasSemana,
    ticket: vendas.length ? vendido / vendas.length : 0, clientes: new Set(vendas.map((p) => p.cliente_id)).size,
    mediaDia: porDia.size ? vendido / porDia.size : 0,
    projecao: ini === hoje.slice(0, 7) + '-01' && fim >= hoje && fim <= fimDoMes(hoje) ? projetar(entre, primeira, hoje) : null,
  }
}

// Quanto o mês deve fechar: o que já vendeu + a média de cada dia da semana que falta.
// A média usa até 4 semanas antes de hoje e conta os dias parados (feriado, folga) como zero, para não prometer demais.
function projetar(entre: (a: string, b: string) => Pedido[], primeira: string | undefined, hoje: string) {
  const ontem = somaDias(hoje, -1), quatro = somaDias(hoje, -28)
  const de = primeira && primeira > quatro ? primeira : quatro
  const base = primeira && de <= ontem ? listaDias(de, ontem) : []
  const restantes = listaDias(somaDias(hoje, 1), fimDoMes(hoje))
  const vendido = total(entre(hoje.slice(0, 7) + '-01', hoje)), deHoje = total(entre(hoje, hoje))
  const comum = { vendido, base: base.length, de, uteis: [hoje, ...restantes].filter((d) => semana(d) < 5).length }
  if (base.length < 7) return { ...comum, fecha: null } // pouco histórico: melhor não chutar
  const media = DIAS_SEMANA.map((_, k) => { const ds = base.filter((d) => semana(d) === k); return ds.length ? ds.reduce((s, d) => s + total(entre(d, d)), 0) / ds.length : 0 })
  return { ...comum, fecha: vendido + Math.max(0, media[semana(hoje)] - deHoje) + restantes.reduce((s, d) => s + media[semana(d)], 0) }
}
export type Painel = ReturnType<typeof montarPainel>

// Dos 10 que mais faturam nos últimos 28 dias, os que acabam em até 7 dias no ritmo atual.
export function acabando(itens: ItemMargem[], estoque: Map<string, EstoqueProduto>, primeira: string | undefined, hoje: string) {
  const quatro = somaDias(hoje, -27)
  const de = primeira && primeira > quatro ? primeira : quatro
  const dias = listaDias(de, hoje).length
  if (dias < 7) return []
  return [...agrupar(itens.filter((i) => i.dia >= de && i.dia <= hoje), (i) => i.produto)]
    .sort((a, b) => b[1].venda - a[1].venda).slice(0, 10)
    .map(([id, s]) => { const saldo = Math.max(0, Number(estoque.get(id)?.saldo ?? 0)); return { id, saldo, dias: saldo / (s.quantidade / dias) } })
    .filter((x) => x.dias <= 7).sort((a, b) => a.dias - b.dias)
}

// Meta e ponto de equilíbrio. Só responde o que os números informados permitem.
export function avaliarMeta(m: Meta, p: { vendido: number; fecha: number | null; uteis: number }, margemPct: number | null) {
  const alvo = (valor: number) => {
    const falta = Math.max(0, valor - p.vendido)
    return { valor, falta, feito: Math.min(100, (p.vendido / valor) * 100), porDia: falta && p.uteis ? falta / p.uteis : null, chega: falta === 0 ? true : p.fecha === null ? null : p.fecha >= valor }
  }
  return {
    meta: m.meta ? alvo(m.meta) : null,
    equilibrio: m.despesas && margemPct && margemPct > 0 ? alvo(m.despesas / (margemPct / 100)) : null,
  }
}
