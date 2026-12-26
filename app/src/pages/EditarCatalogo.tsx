import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Aviso, Cabecalho, Icone } from '../components/ui'
import { ordemCategoria, ordemItemCatalogo } from '../lib/catalogo'
import { db } from '../lib/db'
import { brl } from '../lib/formato'
import { fotoDoProduto } from '../lib/fotos'
import { supabase } from '../lib/supabase'
import type { Categoria, Produto } from '../lib/tipos'

// Editar catálogo (só gestor): o que aparece e em que ordem, no catálogo online (/loja e
// links dos clientes) e no catálogo em PDF. Grava direto no banco, então precisa de internet.
//  - categorias: ordem (setas) e esconder a categoria inteira
//  - itens de cada categoria: ordem (setas), aparece ou não, destaque (★, vai para o topo)

const SEM = 'sem'

export default function EditarCatalogo() {
  // categoria aberta (id ou SEM) fica no endereço, para voltar nela depois de editar um item
  const [params, setParams] = useSearchParams()
  const aberta = params.get('cat')
  const setAberta = (id: string | null) => setParams(id ? { cat: id } : {})
  const [msg, setMsg] = useState<{ tipo: 'erro' | 'ok'; texto: string } | null>(null)
  const fila = useRef<Promise<unknown>>(Promise.resolve()) // grava um toque de cada vez, na ordem

  const categorias = useLiveQuery(async () => (await db.categorias.toArray()).filter((c) => c.ativo).sort(ordemCategoria), []) ?? []
  const produtos = useLiveQuery(() => db.produtos.filter((p) => p.ativo).toArray(), []) ?? []

  const daCategoria = (id: string) => produtos.filter((p) => (p.categoria_id ?? SEM) === (id === SEM ? SEM : id)).sort(ordemItemCatalogo)
  const temSem = produtos.some((p) => !p.categoria_id || !categorias.some((c) => c.id === p.categoria_id))

  function gravar(tarefa: () => Promise<string | null>) {
    setMsg(null)
    fila.current = fila.current.then(async () => {
      try {
        const erro = await tarefa()
        if (erro) setMsg({ tipo: 'erro', texto: erro })
      } catch {
        setMsg({ tipo: 'erro', texto: 'Sem internet: a mudança não foi salva.' })
      }
    })
  }

  // ---------- categorias ----------
  function moverCategoria(i: number, d: -1 | 1) {
    const lista = [...categorias]
    const j = i + d
    if (j < 0 || j >= lista.length) return
    ;[lista[i], lista[j]] = [lista[j], lista[i]]
    const antes = categorias.map((c) => ({ ...c }))
    void db.categorias.bulkPut(lista.map((c, k) => ({ ...c, ordem: k + 1 })))
    gravar(async () => {
      const { data, error } = await supabase.rpc('ordenar_categorias', { p_ids: lista.map((c) => c.id) })
      if (error) { await db.categorias.bulkPut(antes); return 'Não salvou a ordem: ' + error.message }
      await db.categorias.bulkPut((data ?? []) as Categoria[])
      return null
    })
  }

  function mostrarCategoria(c: Categoria, mostrar: boolean) {
    void db.categorias.put({ ...c, mostrar_catalogo: mostrar })
    gravar(async () => {
      const { data, error } = await supabase.from('categorias').update({ mostrar_catalogo: mostrar }).eq('id', c.id).select().single()
      if (error) { await db.categorias.put(c); return 'Não salvou: ' + error.message }
      await db.categorias.put(data as Categoria)
      return null
    })
  }

  // ---------- itens ----------
  function salvarOrdemItens(lista: Produto[]) {
    const antes = lista.map((p) => ({ ...p }))
    void db.produtos.bulkPut(lista.map((p, k) => ({ ...p, ordem_catalogo: k + 1 })))
    gravar(async () => {
      const { data, error } = await supabase.rpc('ordenar_produtos_catalogo', { p_ids: lista.map((p) => p.id) })
      if (error) { await db.produtos.bulkPut(antes); return 'Não salvou a ordem: ' + error.message }
      await db.produtos.bulkPut((data ?? []) as Produto[])
      return null
    })
  }

  function moverItem(lista: Produto[], i: number, d: -1 | 1) {
    const j = i + d
    if (j < 0 || j >= lista.length) return
    const nova = [...lista]
    ;[nova[i], nova[j]] = [nova[j], nova[i]]
    salvarOrdemItens(nova)
  }

  function mudarItem(p: Produto, campos: Partial<Pick<Produto, 'mostrar_catalogo' | 'destaque'>>) {
    void db.produtos.put({ ...p, ...campos })
    gravar(async () => {
      const { data, error } = await supabase.from('produtos').update(campos).eq('id', p.id).select().single()
      if (error) { await db.produtos.put(p); return 'Não salvou: ' + error.message }
      await db.produtos.put(data as Produto)
      return null
    })
  }

  const aviso = msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>

  // ---------- tela da categoria aberta ----------
  if (aberta) {
    const cat = categorias.find((c) => c.id === aberta)
    const lista = daCategoria(aberta)
    const escondida = cat?.mostrar_catalogo === false
    return (
      <>
        <Cabecalho titulo={cat?.nome ?? 'Sem categoria'} voltar={false} acao={
          <button className="rounded-lg px-2 py-1 text-sm font-semibold text-white" onClick={() => { setAberta(null); setMsg(null) }}>Pronto</button>
        } />
        <main className="space-y-3 p-4 pb-24">
          <button className="flex items-center gap-1 text-sm font-semibold text-marca-700" onClick={() => { setAberta(null); setMsg(null) }}>
            <Icone nome="voltar" className="h-4 w-4" /> Voltar para as categorias
          </button>
          {escondida && <Aviso tipo="alerta">Esta categoria está escondida: nenhum item dela aparece no catálogo.</Aviso>}
          <p className="text-sm text-stone-600">Use as setas para mudar a ordem. ★ põe o item também em Destaques, no topo do catálogo. A chave mostra ou esconde o item. Toque no nome para mudar foto, preço ou descrição.</p>
          {aviso}
          <div className="flex justify-end">
            <button className="text-sm font-semibold text-marca-700" onClick={() => salvarOrdemItens([...lista].sort((a, b) => a.nome.localeCompare(b.nome)))}>
              Colocar em ordem alfabética
            </button>
          </div>
          <ul className="cartao divide-y divide-stone-100 p-0">
            {lista.map((p, i) => {
              const foto = fotoDoProduto(p)
              return (
                <li key={p.id} className={'flex items-center gap-2 px-2 py-2 ' + (p.mostrar_catalogo ? '' : 'bg-stone-50')}>
                  <div className="flex flex-col">
                    <button className="rounded p-1 text-marca-700 disabled:opacity-20" disabled={i === 0} onClick={() => moverItem(lista, i, -1)} aria-label="Subir">▲</button>
                    <button className="rounded p-1 text-marca-700 disabled:opacity-20" disabled={i === lista.length - 1} onClick={() => moverItem(lista, i, 1)} aria-label="Descer">▼</button>
                  </div>
                  <div className={'flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white ring-1 ring-stone-200 ' + (p.mostrar_catalogo ? '' : 'opacity-40')}>
                    {foto ? <img src={foto} alt="" loading="lazy" className="h-full w-full object-contain" /> : <img src="/logo.png" alt="" className="w-2/3 opacity-20" />}
                  </div>
                  <Link to={`/produtos/${p.id}`} className={'min-w-0 flex-1 ' + (p.mostrar_catalogo ? '' : 'opacity-50')}>
                    <p className="line-clamp-2 text-sm font-semibold leading-tight">{p.nome}</p>
                    <p className="text-xs text-stone-500">{p.codigo} · {brl(p.preco_venda)}{p.mostrar_catalogo ? '' : ' · escondido'}</p>
                  </Link>
                  <button className={'shrink-0 rounded-full px-1.5 text-2xl leading-none ' + (p.destaque ? 'text-amber-500' : 'text-stone-300')}
                    onClick={() => mudarItem(p, { destaque: !p.destaque })} aria-label={p.destaque ? 'Tirar dos destaques' : 'Pôr em destaque'}>★</button>
                  <Chave ligada={p.mostrar_catalogo} onChange={(v) => mudarItem(p, { mostrar_catalogo: v })} rotulo="Aparece no catálogo" />
                </li>
              )
            })}
            {!lista.length && <li className="p-6 text-center text-sm text-stone-500">Nenhum produto nesta categoria.</li>}
          </ul>
        </main>
      </>
    )
  }

  // ---------- lista de categorias ----------
  const destaques = produtos.filter((p) => p.destaque && p.mostrar_catalogo)
  return (
    <>
      <Cabecalho titulo="Editar catálogo" voltar="/mais" />
      <main className="space-y-3 p-4 pb-24">
        <p className="text-sm text-stone-600">
          Vale para o catálogo online (link /loja e links dos clientes) e para o catálogo em PDF. Mude a ordem das categorias com as setas e toque numa categoria para arrumar os itens dela.
        </p>
        <a className="btn-secundario w-full" href="/loja" target="_blank" rel="noreferrer"><Icone nome="livro" /> Ver como o cliente vê</a>
        {aviso}
        {destaques.length > 0 && (
          <p className="text-sm text-stone-600"><span className="text-amber-500">★</span> {destaques.length} item(ns) em Destaques, no topo do catálogo.</p>
        )}
        <ul className="cartao divide-y divide-stone-100 p-0">
          {categorias.map((c, i) => {
            const itens = daCategoria(c.id)
            const visiveis = itens.filter((p) => p.mostrar_catalogo).length
            const mostrar = c.mostrar_catalogo !== false
            return (
              <li key={c.id} className={'flex items-center gap-2 px-2 py-2 ' + (mostrar ? '' : 'bg-stone-50')}>
                <div className="flex flex-col">
                  <button className="rounded p-1 text-marca-700 disabled:opacity-20" disabled={i === 0} onClick={() => moverCategoria(i, -1)} aria-label="Subir">▲</button>
                  <button className="rounded p-1 text-marca-700 disabled:opacity-20" disabled={i === categorias.length - 1} onClick={() => moverCategoria(i, 1)} aria-label="Descer">▼</button>
                </div>
                <button className={'min-w-0 flex-1 py-1 text-left ' + (mostrar ? '' : 'opacity-50')} onClick={() => { setAberta(c.id); setMsg(null); window.scrollTo(0, 0) }}>
                  <p className="font-semibold">{c.nome}</p>
                  <p className="text-xs text-stone-500">{mostrar ? `${visiveis} de ${itens.length} item(ns) no catálogo` : 'Escondida do catálogo'}</p>
                </button>
                <Chave ligada={mostrar} onChange={(v) => mostrarCategoria(c, v)} rotulo="Categoria no catálogo" />
                <Icone nome="voltar" className="h-4 w-4 shrink-0 rotate-180 text-stone-400" />
              </li>
            )
          })}
          {temSem && (
            <li className="flex items-center gap-2 px-2 py-2">
              <button className="min-w-0 flex-1 py-1 pl-8 text-left" onClick={() => { setAberta(SEM); setMsg(null); window.scrollTo(0, 0) }}>
                <p className="font-semibold">Sem categoria</p>
                <p className="text-xs text-stone-500">Aparece no fim, como "Outros". Separe em Mais &gt; Categorias de produtos.</p>
              </button>
              <Icone nome="voltar" className="h-4 w-4 shrink-0 rotate-180 text-stone-400" />
            </li>
          )}
        </ul>
      </main>
    </>
  )
}

function Chave({ ligada, onChange, rotulo }: { ligada: boolean; onChange: (v: boolean) => void; rotulo: string }) {
  return (
    <button role="switch" aria-checked={ligada} aria-label={rotulo} onClick={() => onChange(!ligada)}
      className={'relative h-7 w-12 shrink-0 rounded-full transition-colors ' + (ligada ? 'bg-marca-600' : 'bg-stone-300')}>
      <span className={'absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ' + (ligada ? 'left-[1.375rem]' : 'left-0.5')} />
    </button>
  )
}
