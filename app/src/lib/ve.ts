import { supabase } from './supabase'

// Ponte com a Edge Function do VendasExternas (emissor fiscal). Só o gestor usa.
// A prévia do Netlify (endereço com "--") usa a função de teste, para mudanças
// na integração não afetarem a produção antes do OK.
const ehPrevia = typeof location !== 'undefined' && location.hostname.includes('--')
export const FUNCAO_VE = ehPrevia ? 'vendasexternas-previa' : 'vendasexternas'
export const SITE_VE = 'https://vendasexternas.com.br/'

export async function chamarVe(corpo: Record<string, unknown>) {
  const { data: d, error } = await supabase.functions.invoke(FUNCAO_VE, { body: corpo })
  if (error) {
    // tenta ler a mensagem que a função devolveu
    const ctx = (error as { context?: Response }).context
    let msg = error.message
    try { const j = await ctx?.json(); if (j?.erro) msg = j.erro } catch { /* ignora */ }
    throw new Error(msg)
  }
  if (d?.erro) throw new Error(d.erro)
  return d
}

export type EnvioVe = { pedido_id: string; ve_codigo: number | null; enviado_em: string | null; erro: string | null }
