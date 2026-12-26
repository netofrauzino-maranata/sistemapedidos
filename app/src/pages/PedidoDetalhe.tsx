import { linkGoogleMaps, linkWaze, temLocalizacao } from '../lib/mapa'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useOnline } from '../components/Layout'
import { CartaoLayout } from '../components/LayoutLoja'
import { Aviso, Cabecalho, Icone } from '../components/ui'
import { repetirPedido } from '../lib/repetir'
import { useAuth } from '../lib/auth'
import { db } from '../lib/db'
import { brl, data, dataHora, docFormatado, foneFormatado, num, soDigitos } from '../lib/formato'
import { nomeCliente } from '../lib/hooks'
import { abrirPdf, compartilharPdf, pdfPedido } from '../lib/pdf'
import { fotoDoProduto, paraDataUrl } from '../lib/fotos'
import { imprimir, lerConfig, montarCupom } from '../lib/impressora'
import { supabase } from '../lib/supabase'
import { sincronizar } from '../lib/sync'
import { chamarVe, SITE_VE, type EnvioVe } from '../lib/ve'
import { STATUS_COR, STATUS_LABEL, type Pedido, type StatusPedido } from '../lib/tipos'

export default function PedidoDetalhe() {
  const { id } = useParams()
  const nav = useNavigate()
  const { gestor, perfil } = useAuth()
  const online = useOnline()
  const [msg, setMsg] = useState<{ tipo: 'erro' | 'ok'; texto: string } | null>(null)
  const [mudando, setMudando] = useState(false)
  const [imprimindo, setImprimindo] = useState(false)
  const [envioVe, setEnvioVe] = useState<EnvioVe | null>(null)
  const [emitindo, setEmitindo] = useState(false)

  // situação do envio ao VendasExternas (só o gestor lê)
  useEffect(() => {
    if (!gestor || !online || !id) return
    let vivo = true
    void supabase.from('ve_pedidos').select('*').eq('pedido_id', id).maybeSingle()
      .then(({ data: d }) => { if (vivo) setEnvioVe((d as EnvioVe | null) ?? null) })
    return () => { vivo = false }
  }, [gestor, online, id])

  const dados = useLiveQuery(async () => {
    const pedido = await db.pedidos.get(id!)
    if (!pedido) return null
    const prods = (await db.produtos.bulkGet(pedido.itens.map((i) => i.produto_id))).filter(Boolean)
    const gtins = new Map(prods.map((x) => [x!.id, x!.gtin]))
    const urlsFotos = new Map(prods.map((x) => [x!.id, fotoDoProduto(x!)]))
    const [cliente, vendedor, empresa, condicao, forma] = await Promise.all([
      db.clientes.get(pedido.cliente_id), db.perfis.get(pedido.vendedor_id), db.empresa.get(1),
      pedido.condicao_pagamento_id ? db.condicoes.get(pedido.condicao_pagamento_id) : undefined,
      pedido.forma_pagamento_id ? db.formas.get(pedido.forma_pagamento_id) : undefined,
    ])
    const tabela = cliente?.tabela_preco_id ? (await db.tabelasPreco.get(cliente.tabela_preco_id))?.nome ?? null : null
    return { pedido, cliente, vendedor, empresa, condicao, forma, gtins, urlsFotos, tabela }
  }, [id])

  // fotos dos itens já convertidas para o PDF (carrega ao abrir a tela, para o botão gerar na hora)
  const [fotos, setFotos] = useState<Map<string, string>>(new Map())
  const chaveFotos = dados ? [...dados.urlsFotos].map(([k, u]) => k + u).join() : ''
  useEffect(() => {
    if (!dados) return
    let vivo = true
    void Promise.all([...dados.urlsFotos].filter(([, u]) => u).map(async ([k, u]) => [k, await paraDataUrl(u!, 300)] as const))
      .then((l) => { if (vivo) setFotos(new Map(l.filter(([, d]) => d) as [string, string][])) })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveFotos])

  if (dados === undefined) return null
  if (dados === null) return <><Cabecalho titulo="Pedido" voltar /><p className="p-6 text-center">Pedido não encontrado.</p></>
  const { pedido: p, cliente: c } = dados
  const podeEditar = gestor || (p.vendedor_id === perfil?.id && ['orcamento', 'pendente'].includes(p.status))
  const nomeArq = `${p.status === 'orcamento' ? 'orcamento' : 'pedido'}-${p.numero ?? 'provisorio'}-${soDigitos(c?.cpf_cnpj) || 'cliente'}.pdf`

  async function mudarStatus(status: StatusPedido) {
    if (status === 'cancelado' && !confirm('Cancelar este pedido? O estoque será devolvido.')) return
    setMsg(null); setMudando(true)
    try {
      if (p._sync !== 'ok') {
        // ainda não foi para o servidor: muda local e envia
        await db.pedidos.update(p.id, { status, _sync: 'pendente' })
        await sincronizar()
      } else {
        const { data: r, error } = await supabase.rpc('mudar_status_pedido', { p_id: p.id, p_status: status })
        if (error) throw error
        await db.pedidos.update(p.id, { status: (r as Pedido).status, atualizado_em: (r as Pedido).atualizado_em })
        void sincronizar()
      }
      setMsg({ tipo: 'ok', texto: `Pedido marcado como ${STATUS_LABEL[status].toLowerCase()}.` })
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message })
    } finally { setMudando(false) }
  }

  async function emitirNf() {
    if (!confirm('Enviar este pedido para o VendasExternas? Ele chega lá em aberto: confira condição, observação e dados fiscais e emita a nota por lá.')) return
    setMsg(null); setEmitindo(true)
    try {
      const r = await chamarVe({ acao: 'enviar_pedidos', ids: [p.id], auto_cadastrar: true }) as
        { enviados: { ve_codigo: number }[]; ja_enviados: number; erros: { erro: string }[] }
      if (r.erros.length) throw new Error(r.erros[0].erro)
      if (r.enviados.length) setMsg({ tipo: 'ok', texto: `Enviado ao VendasExternas${r.enviados[0].ve_codigo ? ' (atendimento ' + r.enviados[0].ve_codigo + ')' : ''}. Abra o VendasExternas para conferir e emitir a nota.` })
      else if (r.ja_enviados) setMsg({ tipo: 'ok', texto: 'Este pedido já estava no VendasExternas.' })
    } catch (e) {
      setMsg({ tipo: 'erro', texto: 'Não foi para o VendasExternas: ' + (e as Error).message })
    } finally {
      setEmitindo(false)
      const { data: d } = await supabase.from('ve_pedidos').select('*').eq('pedido_id', p.id).maybeSingle()
      setEnvioVe((d as EnvioVe | null) ?? null)
      void sincronizar()
    }
  }

  async function imprimirCupom() {
    const cfg = lerConfig()
    setImprimindo(true)
    try { await imprimir(await montarCupom(dados!, cfg), cfg) }
    catch (e) { alert('Não foi possível imprimir: ' + (e as Error).message + '\nConfira em Mais > Impressora Bluetooth.') }
    finally { setImprimindo(false) }
  }

  async function duplicar() {
    if (await repetirPedido(p)) nav('/pedidos/novo')
  }

  function whatsapp() {
    const fone = soDigitos(c?.whatsapp || c?.telefone)
    const linhas = [
      `*${p.status === 'orcamento' ? 'Orçamento' : 'Pedido'} ${p.numero ? '#' + p.numero : ''} · ${dados!.empresa?.nome_fantasia ?? 'Maranata'}*`,
      ...p.itens.map((i) => `• ${num(i.quantidade)} ${i.unidade} ${i.produto_nome} = ${brl(i.total)}`),
      `*Total: ${brl(p.total)}*`,
    ]
    window.open(`https://wa.me/${fone ? '55' + fone.replace(/^55/, '') : ''}?text=${encodeURIComponent(linhas.join('\n'))}`, '_blank')
  }

  const proximos: StatusPedido[] = gestor
    ? (({ orcamento: ['pendente'], pendente: ['confirmado'], confirmado: ['faturado'], faturado: ['entregue'], entregue: [], cancelado: ['pendente'] } as Record<StatusPedido, StatusPedido[]>)[p.status])
    : []

  return (
    <>
      <Cabecalho titulo={p.numero ? `Pedido #${p.numero}` : 'Pedido (não enviado)'} voltar="/pedidos"
        acao={podeEditar && p.status !== 'cancelado' ? <Link to={`/pedidos/${p.id}/editar`} className="rounded-full p-2 hover:bg-white/10" aria-label="Editar"><Icone nome="editar" /></Link> : undefined} />
      <main className="space-y-3 p-4">
        {p._sync === 'pendente' && <Aviso tipo="alerta">Salvo no celular. Será enviado assim que houver internet.</Aviso>}
        {p._sync === 'erro' && <Aviso tipo="erro">Não foi aceito pelo servidor: {p._erro}</Aviso>}
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

        <div className="cartao">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link to={c ? `/clientes/${c.id}` : '#'} className="block truncate text-lg font-bold">{nomeCliente(c)}</Link>
              <p className="text-sm text-stone-500">{c?.razao_social} · {docFormatado(c?.cpf_cnpj)}</p>
              <p className="text-sm text-stone-500">{[c?.cidade, c?.uf].filter(Boolean).join('/')}{c?.telefone ? ' · ' + foneFormatado(c.telefone) : ''}</p>
            </div>
            <span className={'etiqueta ' + STATUS_COR[p.status]}>{STATUS_LABEL[p.status]}</span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div><dt className="text-stone-500">Data</dt><dd className="font-medium">{dataHora(p.data_pedido)}</dd></div>
            <div><dt className="text-stone-500">Vendedor</dt><dd className="font-medium">{dados.vendedor?.nome ?? '—'}</dd></div>
            <div><dt className="text-stone-500">Pagamento</dt><dd className="font-medium">{[dados.condicao?.nome, dados.forma?.nome].filter(Boolean).join(' / ') || '—'}</dd></div>
            <div><dt className="text-stone-500">Entrega</dt><dd className="font-medium">{p.data_entrega ? data(p.data_entrega) : '—'}</dd></div>
            {p.nfe_numero && <div><dt className="text-stone-500">NF-e</dt><dd className="font-medium">{p.nfe_numero}</dd></div>}
          </dl>
          {temLocalizacao(c) && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <a className="btn-secundario py-1.5 text-sm" href={linkGoogleMaps(c.latitude, c.longitude)} target="_blank" rel="noreferrer"><Icone nome="mapa" /> Google Maps</a>
              <a className="btn-secundario py-1.5 text-sm" href={linkWaze(c.latitude, c.longitude)} target="_blank" rel="noreferrer"><Icone nome="caminhao" /> Waze</a>
            </div>
          )}
        </div>

        <div className="cartao p-0">
          <ul className="divide-y divide-stone-100">
            {p.itens.map((i) => (
              <li key={i.id} className="flex items-center gap-2 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{i.produto_nome}</p>
                  <p className="text-xs text-stone-500">{num(i.quantidade)} {i.unidade} × {brl(i.preco_unitario)}{i.desconto ? ` − ${brl(i.desconto)}` : ''}</p>
                </div>
                <p className="font-bold">{brl(i.total)}</p>
              </li>
            ))}
          </ul>
          <div className="space-y-1 border-t border-stone-100 px-4 py-3 text-sm">
            <div className="flex justify-between"><span>Subtotal</span><span>{brl(p.subtotal)}</span></div>
            {!!p.desconto && <div className="flex justify-between text-red-700"><span>Desconto</span><span>− {brl(p.desconto)}</span></div>}
            {!!p.frete && <div className="flex justify-between"><span>Frete</span><span>{brl(p.frete)}</span></div>}
            <div className="flex justify-between text-lg font-extrabold text-marca-700"><span>Total</span><span>{brl(p.total)}</span></div>
          </div>
        </div>

        <CartaoLayout clienteId={p.cliente_id} />

        {p.observacao && <div className="cartao text-sm"><b>Observação:</b> {p.observacao}</div>}
        {gestor && p.observacao_interna && <div className="cartao text-sm"><b>Interna:</b> {p.observacao_interna}</div>}

        <div className="grid grid-cols-2 gap-2">
          <button className="btn-primario" onClick={() => void compartilharPdf(pdfPedido({ ...dados, fotos }), nomeArq, `Pedido ${p.numero ?? ''}`)}><Icone nome="pdf" /> Enviar PDF</button>
          <button className="btn-secundario" onClick={() => abrirPdf(pdfPedido({ ...dados, fotos }))}><Icone nome="pdf" /> Ver / imprimir</button>
          <button className="btn-secundario" onClick={whatsapp}><Icone nome="whatsapp" /> WhatsApp</button>
          <button className="btn-secundario" onClick={() => void duplicar()}><Icone nome="mais" /> Duplicar venda</button>
          <button className="btn-secundario col-span-2" disabled={imprimindo} onClick={() => void imprimirCupom()}><Icone nome="impressora" /> {imprimindo ? 'Imprimindo...' : 'Impressora Bluetooth'}</button>
        </div>

        {gestor && (() => {
          const troca = /troca/i.test(dados.forma?.nome ?? '')
          const bloqueio = p.status === 'orcamento' ? 'Orçamento não vai para nota. Marque como pendente primeiro.'
            : p.status === 'cancelado' ? 'Pedido cancelado não vai para nota.'
            : troca ? 'Troca não vai para nota.'
            : p._sync !== 'ok' ? 'O pedido ainda não chegou ao servidor. Aguarde sincronizar.'
            : !online ? 'Emitir NF precisa de internet.' : null
          return (
            <div className="cartao space-y-2">
              <h2 className="font-bold">Nota fiscal</h2>
              {envioVe?.ve_codigo ? (
                <>
                  <p className="text-sm">Enviado ao VendasExternas{envioVe.enviado_em ? ' em ' + dataHora(envioVe.enviado_em) : ''} · atendimento <b>{envioVe.ve_codigo}</b>. Confira e emita a nota por lá.</p>
                  <a className="btn-secundario w-full" href={SITE_VE} target="_blank" rel="noreferrer"><Icone nome="pdf" /> Abrir VendasExternas</a>
                </>
              ) : (
                <>
                  <p className="text-xs text-stone-500">Manda este pedido para o VendasExternas em aberto. Lá você ajusta condição, observação ou dados fiscais e emite a NF.</p>
                  {bloqueio && <p className="text-xs text-stone-500">{bloqueio}</p>}
                  {envioVe?.erro && <Aviso tipo="erro">Última tentativa: {envioVe.erro}</Aviso>}
                  <button className="btn-primario w-full" disabled={!!bloqueio || emitindo} onClick={() => void emitirNf()}>
                    <Icone nome="pdf" /> {emitindo ? 'Enviando...' : envioVe?.erro ? 'Tentar de novo' : 'Emitir NF'}
                  </button>
                </>
              )}
            </div>
          )
        })()}

        {(proximos.length > 0 || (podeEditar && p.status !== 'cancelado')) && (
          <div className="cartao space-y-2">
            <h2 className="font-bold">Situação</h2>
            {!online && p._sync === 'ok' && <p className="text-xs text-stone-500">Mudar situação precisa de internet.</p>}
            <div className="flex flex-wrap gap-2">
              {proximos.map((s) => (
                <button key={s} className="btn-primario" disabled={mudando || (!online && p._sync === 'ok')} onClick={() => void mudarStatus(s)}>
                  Marcar {STATUS_LABEL[s].toLowerCase()}
                </button>
              ))}
              {podeEditar && p.status !== 'cancelado' && (
                <button className="btn-perigo" disabled={mudando || (!online && p._sync === 'ok')} onClick={() => void mudarStatus('cancelado')}>Cancelar pedido</button>
              )}
            </div>
          </div>
        )}
      </main>
    </>
  )
}
