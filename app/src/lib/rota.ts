import { db } from './db'
import { baixarLayoutsDaRota } from './layout'
import { supabase } from './supabase'
import type { Perfil } from './tipos'

// Rota de entrega do motorista.
// O gestor monta e envia pela tela Carga (salvar_rota). O motorista lê pela função
// minhas_rotas (sem preços) e marca as entregas por marcar_entrega.
// Tudo fica guardado no celular (localStorage): sem internet ele continua vendo a rota
// e marcando; as marcações vão para o servidor quando a rede voltar.

export interface ClienteRota {
  id: string; codigo: number | null; razao_social: string; nome_fantasia: string | null
  telefone: string | null; whatsapp: string | null; contato: string | null
  cep: string | null; logradouro: string | null; numero: string | null; complemento: string | null
  bairro: string | null; cidade: string | null; uf: string | null
  latitude: number | null; longitude: number | null
}
export interface ItemRota { codigo: string; nome: string; unidade: string; quantidade: number }
export interface Parada {
  id: string; ordem: number; entregue_em: string | null
  cliente: ClienteRota; pedidos: number[]; itens: ItemRota[]
}
export interface Rota { id: string; dia: string; observacao: string | null; paradas: Parada[] }

type Pendente = { entregue: boolean; quando: string }
type LocPendente = { latitude: number; longitude: number; precisao: number | null }

const K_ROTAS = 'maranata-motorista-rotas'
const K_PEND = 'maranata-motorista-entregas'
const K_LOC = 'maranata-motorista-locais'
const K_QUANDO = 'maranata-motorista-atualizado'

function ler<T>(k: string, padrao: T): T {
  try { return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? padrao } catch { return padrao }
}
function gravar(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* sem armazenamento */ }
}

export const ultimaAtualizacao = () => localStorage.getItem(K_QUANDO)
export const entregasPendentes = () => Object.keys(ler<Record<string, Pendente>>(K_PEND, {})).length
export function limparRotaLocal() { [K_ROTAS, K_PEND, K_LOC, K_QUANDO].forEach((k) => localStorage.removeItem(k)) }

// Rotas guardadas + marcações e localizações ainda não enviadas por cima.
export function rotasLocais(): Rota[] {
  const rotas = ler<Rota[]>(K_ROTAS, [])
  const pend = ler<Record<string, Pendente>>(K_PEND, {})
  const locs = ler<Record<string, LocPendente>>(K_LOC, {})
  return rotas.map((r) => ({
    ...r,
    paradas: r.paradas.map((p) => {
      const e = pend[p.id]
      const l = locs[p.cliente.id]
      return {
        ...p,
        entregue_em: e ? (e.entregue ? e.quando : null) : p.entregue_em,
        cliente: l ? { ...p.cliente, latitude: l.latitude, longitude: l.longitude } : p.cliente,
      }
    }),
  }))
}

export function marcarLocal(parada: string, entregue: boolean) {
  const pend = ler<Record<string, Pendente>>(K_PEND, {})
  pend[parada] = { entregue, quando: new Date().toISOString() }
  gravar(K_PEND, pend)
}

export function localizacaoLocal(cliente: string, l: LocPendente) {
  const locs = ler<Record<string, LocPendente>>(K_LOC, {})
  locs[cliente] = l
  gravar(K_LOC, locs)
}

const erroDeRede = (e: unknown) =>
  !navigator.onLine || /fetch|network|Load failed/i.test(String((e as { message?: string })?.message ?? e))

// Envia o que está pendente e baixa a rota de novo. Lança erro só quando não é falta de rede.
export async function atualizarRotas(uid: string): Promise<void> {
  if (!navigator.onLine) return
  // entregas marcadas
  const pend = ler<Record<string, Pendente>>(K_PEND, {})
  for (const [id, e] of Object.entries(pend)) {
    const { error } = await supabase.rpc('marcar_entrega', { p_parada: id, p_entregue: e.entregue, p_quando: e.quando })
    if (error && erroDeRede(error)) return
    const atual = ler<Record<string, Pendente>>(K_PEND, {})
    if (atual[id]?.quando === e.quando) { delete atual[id]; gravar(K_PEND, atual) }
  }
  // localizações salvas no cliente
  const locs = ler<Record<string, LocPendente>>(K_LOC, {})
  for (const [id, l] of Object.entries(locs)) {
    const { error } = await supabase.rpc('salvar_localizacao_cliente', { p_cliente: id, p_latitude: l.latitude, p_longitude: l.longitude, p_precisao: l.precisao })
    if (error && erroDeRede(error)) return
    const atual = ler<Record<string, LocPendente>>(K_LOC, {})
    delete atual[id]; gravar(K_LOC, atual)
  }
  // perfil (se o gestor bloquear ou trocar o perfil, o app percebe)
  const { data: p } = await supabase.from('perfis').select('*').eq('id', uid).maybeSingle()
  if (p) await db.perfis.put(p as Perfil)
  // rotas
  const { data, error } = await supabase.rpc('minhas_rotas')
  if (error) { if (erroDeRede(error)) return; throw new Error(error.message) }
  gravar(K_ROTAS, data ?? [])
  await baixarLayoutsDaRota([...new Set(((data ?? []) as Rota[]).flatMap((r) => r.paradas.map((p) => p.cliente.id)))])
  localStorage.setItem(K_QUANDO, new Date().toISOString())
}

// ---------- lado do gestor (tela Carga) ----------
export interface RotaGestor {
  id: string; dia: string; motorista_id: string
  rota_paradas: { id: string; cliente_id: string; ordem: number; ativo: boolean; entregue_em: string | null }[]
}

export async function rotasDoDia(dia: string): Promise<RotaGestor[]> {
  const { data, error } = await supabase.from('rotas')
    .select('id, dia, motorista_id, rota_paradas(id, cliente_id, ordem, ativo, entregue_em)')
    .eq('dia', dia).eq('ativo', true)
  if (error) throw new Error(error.message)
  return ((data ?? []) as RotaGestor[]).map((r) => ({
    ...r, rota_paradas: r.rota_paradas.filter((p) => p.ativo).sort((a, b) => a.ordem - b.ordem),
  }))
}

export async function enviarRota(dia: string, motorista: string, paradas: { cliente_id: string; pedido_ids: string[] }[]) {
  const { error } = await supabase.rpc('salvar_rota', { p_dia: dia, p_motorista: motorista, p_paradas: paradas })
  if (error) throw new Error(error.message)
}

export async function cancelarRota(id: string) {
  const { error } = await supabase.rpc('cancelar_rota', { p_rota: id })
  if (error) throw new Error(error.message)
}

// Endereço em uma linha (para copiar e mandar).
export function enderecoTexto(c: ClienteRota) {
  const rua = [c.logradouro, c.numero].filter(Boolean).join(', ')
  const cidade = [c.cidade, c.uf].filter(Boolean).join('/')
  return [rua, c.complemento, c.bairro, cidade, c.cep ? 'CEP ' + c.cep : ''].filter(Boolean).join(' - ')
}
