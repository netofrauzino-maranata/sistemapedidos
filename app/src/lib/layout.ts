import { db } from './db'
import { uuid } from './formato'
import { supabase } from './supabase'
import type { LayoutFoto } from './tipos'

// Layout da loja: fotos de como cada prateleira do cliente deve ficar.
// O gestor fotografa (funciona sem internet), vendedor e motorista só consultam.
// A lista fica em db.layouts e os arquivos em db.layoutFotos, para abrir offline.
// No servidor: tabela cliente_layouts e bucket PRIVADO "layouts".

const BUCKET = 'layouts'

const erroDeRede = (e: unknown) =>
  !navigator.onLine || /fetch|network|Load failed/i.test(String((e as { message?: string })?.message ?? e))

export const layoutsDoCliente = async (clienteId: string): Promise<LayoutFoto[]> =>
  (await db.layouts.where('cliente_id').equals(clienteId).toArray())
    .filter((l) => l.ativo).sort((a, b) => a.ordem - b.ordem || a.fotografado_em.localeCompare(b.fotografado_em))

// ---------- gestor: incluir e alterar ----------

// Reduz a foto (até 1280 px, uns 200 a 300 KB): dá para ler a prateleira e não pesa no celular nem no plano grátis.
// Usa <img> porque ele respeita a rotação da foto em qualquer iPhone.
async function reduzir(arquivo: File, max = 1280): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(arquivo)
  try {
    const img = new Image()
    await new Promise<void>((ok, falha) => {
      img.onload = () => ok()
      img.onerror = () => falha(new Error('Não foi possível ler esta foto.'))
      img.src = url
    })
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, 0, 0, c.width, c.height)
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.78))
    if (!blob) throw new Error('Não foi possível ler esta foto.')
    return await blob.arrayBuffer()
  } finally { URL.revokeObjectURL(url) }
}

// Próximo nome sugerido: Prateleira A, B, C...
function proximoTitulo(atuais: LayoutFoto[]) {
  const usadas = new Set(atuais.map((l) => /^prateleira ([a-z])$/i.exec(l.titulo.trim())?.[1].toUpperCase()).filter(Boolean))
  const letra = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((x) => !usadas.has(x))
  return letra ? `Prateleira ${letra}` : `Foto ${atuais.length + 1}`
}

export async function incluirFotoLayout(clienteId: string, arquivo: File): Promise<LayoutFoto> {
  const dados = await reduzir(arquivo)
  const id = uuid()
  const caminho = `${clienteId}/${id}.jpg`
  return db.transaction('rw', db.layouts, db.layoutFotos, async () => {
    const atuais = await layoutsDoCliente(clienteId)
    const agora = new Date().toISOString()
    const novo: LayoutFoto = {
      id, cliente_id: clienteId, titulo: proximoTitulo(atuais), observacao: null,
      ordem: atuais.reduce((m, l) => Math.max(m, l.ordem), 0) + 1, caminho, fotografado_em: agora, ativo: true,
      _sync: 'pendente', _mudou: uuid(), _foto_pendente: true,
    }
    await db.layoutFotos.put({ caminho, dados })
    await db.layouts.put(novo)
    return novo
  })
}

export async function alterarLayout(id: string, p: Partial<Pick<LayoutFoto, 'titulo' | 'observacao' | 'ordem' | 'ativo'>>) {
  await db.layouts.update(id, { ...p, _sync: 'pendente', _mudou: uuid(), _erro: undefined })
}

// O layout mudou: foto nova no mesmo lugar, com nome de arquivo novo (os celulares baixam a nova).
export async function trocarFotoLayout(l: LayoutFoto, arquivo: File) {
  const dados = await reduzir(arquivo)
  const caminho = `${l.cliente_id}/${uuid()}.jpg`
  await db.transaction('rw', db.layouts, db.layoutFotos, async () => {
    await db.layoutFotos.put({ caminho, dados })
    await db.layouts.update(l.id, {
      caminho, fotografado_em: new Date().toISOString(), _foto_pendente: true, _sync: 'pendente', _mudou: uuid(), _erro: undefined,
    })
  })
}

export async function moverLayout(clienteId: string, id: string, passo: -1 | 1) {
  await db.transaction('rw', db.layouts, async () => {
    const lista = await layoutsDoCliente(clienteId)
    const i = lista.findIndex((l) => l.id === id)
    const j = i + passo
    if (i < 0 || j < 0 || j >= lista.length) return
    ;[lista[i], lista[j]] = [lista[j], lista[i]]
    for (const [n, l] of lista.entries()) if (l.ordem !== n + 1) await alterarLayout(l.id, { ordem: n + 1 })
  })
}

// ---------- sincronização ----------

// Envia fotos e alterações pendentes. Reenviar não duplica: id e nome do arquivo nascem no celular.
export async function enviarLayouts() {
  const pendentes = await db.layouts.where('_sync').anyOf('pendente', 'erro').toArray()
  for (const l of pendentes) {
    const falhou = async (e: { message: string }) => {
      if (erroDeRede(e)) throw e
      await db.layouts.update(l.id, { _sync: 'erro', _erro: e.message })
    }
    if (l._foto_pendente) {
      const foto = await db.layoutFotos.get(l.caminho)
      if (!foto) { await falhou({ message: 'A foto não está mais neste celular. Tire de novo.' }); continue }
      // sem upsert: ele exigiria permissão de alterar. Se o arquivo já subiu numa tentativa anterior, segue.
      const { error } = await supabase.storage.from(BUCKET).upload(l.caminho, new Blob([foto.dados], { type: 'image/jpeg' }), { contentType: 'image/jpeg' })
      if (error && !/exists|duplicate/i.test(error.message)) { await falhou(error); continue }
    }
    const { data, error } = await supabase.from('cliente_layouts').upsert({
      id: l.id, cliente_id: l.cliente_id, titulo: l.titulo, observacao: l.observacao, ordem: l.ordem,
      caminho: l.caminho, fotografado_em: l.fotografado_em, ativo: l.ativo,
    }).select().single()
    if (error) { await falhou(error); continue }
    // se mexeram na foto enquanto enviava, continua pendente e vai de novo
    await db.transaction('rw', db.layouts, async () => {
      const atual = await db.layouts.get(l.id)
      if (atual?._mudou === l._mudou) await db.layouts.put({ ...(data as LayoutFoto), _sync: 'ok' })
    })
  }
}

async function baixarArquivo(caminho: string) {
  const { data, error } = await supabase.storage.from(BUCKET).download(caminho)
  if (error) throw error
  await db.layoutFotos.put({ caminho, dados: await data.arrayBuffer() })
}

const buscando = new Map<string, Promise<void>>()
// Uma foto que ainda não está no celular (a tela pede quando vai mostrar).
export function buscarFotoLayout(caminho: string): Promise<void> {
  let p = buscando.get(caminho)
  if (!p) {
    p = baixarArquivo(caminho).finally(() => buscando.delete(caminho))
    buscando.set(caminho, p)
  }
  return p
}

// Guarda no celular as fotos que faltam (para abrir na loja sem internet) e apaga do celular
// as que foram trocadas ou removidas. Roda em segundo plano, uma por vez.
// Gestor vê todos os clientes: para não encher o celular, baixa só quando abre (baixar = false).
let guardando = false
export async function guardarFotosLayout(baixar = true) {
  if (guardando) return
  guardando = true
  try {
    const faltam = await db.transaction('rw', db.layouts, db.layoutFotos, async () => {
      const ativos = (await db.layouts.toArray()).filter((l) => l.ativo || l._foto_pendente)
      const usar = new Set(ativos.map((l) => l.caminho))
      const tem = new Set(await db.layoutFotos.toCollection().primaryKeys())
      await db.layoutFotos.bulkDelete([...tem].filter((c) => !usar.has(c)))
      return ativos.filter((l) => l.ativo && !tem.has(l.caminho)).map((l) => l.caminho)
    })
    if (!baixar) return
    for (const caminho of faltam) {
      if (!navigator.onLine) return
      try { await buscarFotoLayout(caminho) } catch (e) { if (erroDeRede(e)) return }
    }
  } finally { guardando = false }
}

// Motorista: não sincroniza o resto do app, só o layout dos clientes da rota dele.
export async function baixarLayoutsDaRota(clientes: string[]) {
  const { data, error } = clientes.length
    ? await supabase.from('cliente_layouts').select('*').in('cliente_id', clientes).eq('ativo', true)
    : { data: [], error: null }
  if (error) return // sem internet: segue com o que já está no celular
  await db.transaction('rw', db.layouts, async () => {
    await db.layouts.clear()
    await db.layouts.bulkPut((data as LayoutFoto[]).map((l) => ({ ...l, _sync: 'ok' as const })))
  })
  void guardarFotosLayout().catch(() => { /* tenta de novo na próxima */ })
}
