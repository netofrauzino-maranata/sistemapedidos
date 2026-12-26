import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useState } from 'react'
import { Aviso, Cabecalho, CampoData, Folha, Icone, Vazio } from '../components/ui'
import { db } from '../lib/db'
import { brl, data, dataHora, hojeISO, num } from '../lib/formato'
import { useAuth } from '../lib/auth'
import { useClientesMapa, useEmpresa, usePerfisMapa } from '../lib/hooks'
import { cupomCarga, imprimir, lerConfig } from '../lib/impressora'
import { linkGoogleMaps, linkRotaGoogle, linkWaze, temLocalizacao } from '../lib/mapa'
import { abrirPdf, compartilharPdf, pdfCarga } from '../lib/pdf'
import {
  ehTroca, NOME_RELATORIO, porCliente, rotuloCliente, somarItens, STATUS_CARGA, textoCarga, totaisCarga,
  type DadosCarga, type TipoRelatorioCarga,
} from '../lib/carga'
import { cancelarRota, enviarRota, rotasDoDia, type RotaGestor } from '../lib/rota'
import { STATUS_COR, STATUS_LABEL, type FormaPagamento, type Perfil } from '../lib/tipos'

// Carga (só gestor): pega os pedidos aprovados do período (início e final;
// por padrão só hoje), o gestor
// desmarca o que não vai no caminhão e tira a lista de itens, o detalhado
// por cliente e o resumo das vendas, em PDF, na térmica ou em texto.

const ABAS: { id: TipoRelatorioCarga; nome: string }[] = [
  { id: 'vendas', nome: 'Vendas' },
  { id: 'resumo', nome: 'Resumo' },
  { id: 'clientes', nome: 'Por cliente' },
]

const chaveFora = (dia: string) => `maranata-carga-fora-${dia}`
function lerFora(dia: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(chaveFora(dia)) ?? '[]') as string[]) } catch { return new Set() }
}
function gravarFora(dia: string, s: Set<string>) {
  try { localStorage.setItem(chaveFora(dia), JSON.stringify([...s])) } catch { /* sem armazenamento */ }
}
// Itens já ticados no carregamento (checklist da tela), por dia, só neste celular.
const chaveTicados = (dia: string) => `maranata-carga-ticados-${dia}`
function lerTicados(dia: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(chaveTicados(dia)) ?? '[]') as string[]) } catch { return new Set() }
}
function gravarTicados(dia: string, s: Set<string>) {
  try { localStorage.setItem(chaveTicados(dia), JSON.stringify([...s])) } catch { /* sem armazenamento */ }
}
function somarDias(dia: string, n: number) {
  const d = new Date(dia + 'T12:00:00'); d.setDate(d.getDate() + n)
  return d.toLocaleDateString('en-CA')
}

export default function Carga() {
  // Período da carga. A "chave" guarda no celular o que saiu da carga e o que foi
  // ticado: um dia só usa a própria data (igual antes), período usa início_final.
  const [ini, setIni] = useState(hojeISO())
  const [fim, setFim] = useState(hojeISO())
  const dia = ini === fim ? ini : `${ini}_${fim}`
  const [aba, setAba] = useState<TipoRelatorioCarga>('vendas')
  const [vendedor, setVendedor] = useState('')
  const [fora, setFora] = useState<Set<string>>(() => lerFora(hojeISO()))
  const [ticados, setTicados] = useState<Set<string>>(() => lerTicados(hojeISO()))
  const { perfil } = useAuth()
  const [imprimindo, setImprimindo] = useState(false)
  const [enviando, setEnviando] = useState(false) // cupom indo para a térmica
  const [relatorio, setRelatorio] = useState<TipoRelatorioCarga>('resumo')
  const [msg, setMsg] = useState('')
  const clientes = useClientesMapa()
  const perfis = usePerfisMapa()
  const empresa = useEmpresa()
  const formas = useLiveQuery(async () => new Map((await db.formas.toArray()).map((f) => [f.id, f])), []) ?? new Map<string, FormaPagamento>()

  const doDia = useLiveQuery(async () =>
    (await db.pedidos.toArray())
      .filter((p) => {
        if (!(STATUS_CARGA as readonly string[]).includes(p.status)) return false
        const d = new Date(p.data_pedido).toLocaleDateString('en-CA')
        return d >= ini && d <= fim
      })
      .sort((a, b) => (a.numero ?? 0) - (b.numero ?? 0)),
  [ini, fim]) ?? []

  // rotas já enviadas aos motoristas (lidas do servidor). A rota tem um dia só:
  // numa carga de vários dias vale o último dia do período.
  const diaRota = fim
  const [rotas, setRotas] = useState<RotaGestor[]>([])
  const recarregarRotas = useCallback(async () => {
    if (!navigator.onLine) return
    try { setRotas(await rotasDoDia(diaRota)) } catch { /* sem internet */ }
  }, [diaRota])
  useEffect(() => { setRotas([]); void recarregarRotas() }, [recarregarRotas])
  const entregas = new Map(rotas.flatMap((r) => r.rota_paradas.filter((p) => p.entregue_em).map((p) => [p.cliente_id, p.entregue_em!] as const)))

  const vendedores = [...new Set(doDia.map((p) => p.vendedor_id))]
  const listados = vendedor ? doDia.filter((p) => p.vendedor_id === vendedor) : doDia
  const selecionados = listados.filter((p) => !fora.has(p.id))
  const dados: DadosCarga = { titulo: ini === fim ? `Carga de ${data(ini)}` : `Carga de ${data(ini)} a ${data(fim)}`, pedidos: selecionados, clientes, formas, perfis, empresa, vendedor: (vendedor ? perfis.get(vendedor)?.nome : perfil?.nome) ?? undefined }
  const t = totaisCarga(dados)

  function trocarPeriodo(a: string, b: string) {
    if (!a || !b) return
    if (b < a) [a, b] = [b, a]
    setIni(a); setFim(b)
    const chave = a === b ? a : `${a}_${b}`
    setFora(lerFora(chave)); setTicados(lerTicados(chave))
  }
  // As setas andam o período inteiro um dia para trás ou para frente
  const andar = (n: number) => trocarPeriodo(somarDias(ini, n), somarDias(fim, n))
  function ticar(id: string) {
    const s = new Set(ticados)
    if (s.has(id)) s.delete(id); else s.add(id)
    setTicados(s); gravarTicados(dia, s)
  }
  function limparTicados() { const s = new Set<string>(); setTicados(s); gravarTicados(dia, s) }
  function marcar(ids: string[], incluir: boolean) {
    const s = new Set(fora)
    ids.forEach((id) => (incluir ? s.delete(id) : s.add(id)))
    setFora(s); gravarFora(dia, s)
  }

  function abrirImpressao() { setMsg(''); setRelatorio(aba); setImprimindo(true) }
  const nomeArquivo = () => `carga-${dia}-${relatorio}.pdf`
  async function acao(qual: 'ver' | 'pdf' | 'termica' | 'texto') {
    setMsg('')
    try {
      if (qual === 'ver') abrirPdf(pdfCarga(relatorio, dados))
      else if (qual === 'pdf') await compartilharPdf(pdfCarga(relatorio, dados), nomeArquivo(), `${dados.titulo} - ${NOME_RELATORIO[relatorio]}`)
      else if (qual === 'termica') { setEnviando(true); await imprimir(cupomCarga(relatorio, dados, lerConfig()), lerConfig()) }
      else {
        const texto = textoCarga(relatorio, dados)
        if (navigator.share) { try { await navigator.share({ text: texto }); return } catch (e) { if ((e as Error).name === 'AbortError') return } }
        await navigator.clipboard.writeText(texto); setMsg('Texto copiado. Cole no WhatsApp.')
      }
    } catch (e) { setMsg((e as Error).message) }
    finally { setEnviando(false) }
  }

  return (
    <>
      <Cabecalho titulo="Carga" voltar="/mais"
        acao={<button className="rounded-full p-2 hover:bg-white/10" aria-label="Imprimir" disabled={!selecionados.length} onClick={abrirImpressao}><Icone nome="impressora" /></button>} />
      <div className="sticky top-[calc(env(safe-area-inset-top)+3.75rem)] z-10 space-y-2 bg-fundo p-4 pb-2">
        <div className="flex items-end gap-2">
          <button className="btn-secundario px-3" aria-label="Dia anterior" onClick={() => andar(-1)}><Icone nome="voltar" /></button>
          <label className="min-w-0 flex-1 text-xs font-semibold text-stone-500">Início
            <CampoData className="campo px-1 text-center font-bold" value={ini} onChange={(e) => trocarPeriodo(e.target.value, e.target.value > fim ? e.target.value : fim)} />
          </label>
          <label className="min-w-0 flex-1 text-xs font-semibold text-stone-500">Final
            <CampoData className="campo px-1 text-center font-bold" value={fim} onChange={(e) => trocarPeriodo(e.target.value < ini ? e.target.value : ini, e.target.value)} />
          </label>
          <button className="btn-secundario px-3" aria-label="Próximo dia" onClick={() => andar(1)}><Icone nome="voltar" className="h-5 w-5 rotate-180" /></button>
        </div>
        {vendedores.length > 1 && (
          <select className="campo" value={vendedor} onChange={(e) => setVendedor(e.target.value)}>
            <option value="">Todos os vendedores</option>
            {vendedores.map((id) => <option key={id} value={id}>{perfis.get(id)?.nome ?? 'Vendedor'}</option>)}
          </select>
        )}
        <div className="grid grid-cols-3 overflow-hidden rounded-xl ring-1 ring-stone-300">
          {ABAS.map((a) => (
            <button key={a.id} onClick={() => setAba(a.id)}
              className={'py-2 text-sm font-bold ' + (aba === a.id ? 'bg-marca-700 text-white' : 'bg-white text-stone-600')}>{a.nome}</button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <Total rotulo={aba === 'resumo' ? 'Itens' : 'Vendas'} valor={aba === 'resumo' ? String(t.itens) : `${t.vendas}${t.trocas ? ` + ${t.trocas} troca` : ''}`} />
          <Total rotulo="Volumes" valor={num(t.volumes)} />
          <Total rotulo="Vlr. vendas" valor={brl(t.valor)} destaque />
        </div>
      </div>

      <main className="space-y-2 px-4 pb-4">
        {!doDia.length && <Vazio texto="Nenhum pedido aprovado neste período." />}

        {aba === 'vendas' && !!listados.length && <>
          <div className="flex items-center justify-between text-sm">
            <span className="text-stone-500">{selecionados.length} de {listados.length} pedido(s) na carga</span>
            {selecionados.length === listados.length
              ? <button className="font-semibold text-marca-700" onClick={() => marcar(listados.map((p) => p.id), false)}>Desmarcar todos</button>
              : <button className="font-semibold text-marca-700" onClick={() => marcar(listados.map((p) => p.id), true)}>Marcar todos</button>}
          </div>
          {listados.map((p) => {
            const dentro = !fora.has(p.id)
            const forma = p.forma_pagamento_id ? formas.get(p.forma_pagamento_id)?.nome : ''
            return (
              <label key={p.id} className={'cartao flex cursor-pointer items-center gap-3 p-3 ' + (dentro ? '' : 'opacity-50')}>
                <input type="checkbox" className="h-5 w-5 accent-marca-700" checked={dentro} onChange={(e) => marcar([p.id], e.target.checked)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{rotuloCliente(clientes.get(p.cliente_id))}</p>
                  <p className="text-xs text-stone-500">
                    {forma || 'Sem forma'} · #{p.numero ?? '-'} · {num(p.itens.reduce((s, i) => s + Number(i.quantidade), 0))} vol.
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold">{brl(p.total)}</p>
                  {ehTroca(p, formas)
                    ? <span className="etiqueta bg-amber-100 text-amber-800">Troca</span>
                    : <span className={'etiqueta ' + STATUS_COR[p.status]}>{STATUS_LABEL[p.status]}</span>}
                </div>
              </label>
            )
          })}
        </>}

        {aba === 'resumo' && !!selecionados.length && (() => {
          const itens = somarItens(selecionados)
          const feitos = itens.filter((i) => ticados.has(i.produto_id)).length
          return <>
            <div className="flex items-center justify-between text-sm">
              <span className={feitos === itens.length ? 'font-bold text-emerald-700' : 'text-stone-500'}>
                {feitos === itens.length ? 'Tudo carregado' : `${feitos} de ${itens.length} item(ns) carregado(s)`}
              </span>
              {!!feitos && <button className="font-semibold text-marca-700" onClick={limparTicados}>Limpar ticados</button>}
            </div>
            <ul className="cartao divide-y divide-stone-100 p-0">
              {itens.map((i) => {
                const ok = ticados.has(i.produto_id)
                return (
                  <li key={i.produto_id}>
                    <label className={'flex cursor-pointer items-center gap-3 px-4 py-2.5 ' + (ok ? 'bg-emerald-50' : '')}>
                      <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-600" checked={ok} onChange={() => ticar(i.produto_id)} />
                      <span className={'w-16 shrink-0 text-right font-bold ' + (ok ? 'text-stone-400' : 'text-marca-700')}>{num(i.quantidade)} <span className="text-xs font-normal lowercase text-stone-500">{i.unidade}</span></span>
                      <span className={'min-w-0 flex-1 text-sm ' + (ok ? 'text-stone-400 line-through' : '')}><span className="text-stone-500">{i.codigo}</span> {i.nome}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </>
        })()}

        {aba === 'clientes' && !!selecionados.length && <Rota grupos={porCliente(dados)} />}
        {aba === 'clientes' && !!selecionados.length && <RotaMotorista dia={diaRota} grupos={porCliente(dados)} perfis={perfis} rotas={rotas} onMudou={recarregarRotas} />}

        {aba === 'clientes' && porCliente(dados).map((g) => (
          <section key={g.cliente?.id ?? g.pedidos[0].id} className="cartao p-0">
            <div className="flex items-center justify-between gap-3 border-b border-stone-100 px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-semibold">{rotuloCliente(g.cliente)}</p>
                <p className="text-xs text-stone-500">{g.cliente?.cidade ?? ''} · {g.pedidos.map((p) => '#' + (p.numero ?? '-')).join(', ')}</p>
                {entregas.get(g.cliente?.id ?? '') && <p className="text-xs font-semibold text-emerald-700">Entregue {dataHora(entregas.get(g.cliente?.id ?? ''))}</p>}
              </div>
              <p className="shrink-0 font-bold">{brl(g.pedidos.reduce((s, p) => s + Number(p.total), 0))}</p>
            </div>
            {temLocalizacao(g.cliente) ? (
              <div className="grid grid-cols-2 gap-2 border-b border-stone-100 px-4 py-2">
                <a className="btn-secundario py-1.5 text-sm" href={linkGoogleMaps(g.cliente.latitude, g.cliente.longitude)} target="_blank" rel="noreferrer"><Icone nome="mapa" /> Google Maps</a>
                <a className="btn-secundario py-1.5 text-sm" href={linkWaze(g.cliente.latitude, g.cliente.longitude)} target="_blank" rel="noreferrer"><Icone nome="caminhao" /> Waze</a>
              </div>
            ) : (
              <p className="border-b border-stone-100 px-4 py-1.5 text-xs text-stone-400">Sem localização salva{g.cliente?.logradouro ? ` · ${g.cliente.logradouro}${g.cliente.numero ? ', ' + g.cliente.numero : ''}${g.cliente.bairro ? ' - ' + g.cliente.bairro : ''}` : ''}</p>
            )}
            <ul className="divide-y divide-stone-50">
              {g.pedidos.flatMap((p) => p.itens).map((i) => (
                <li key={i.id} className="flex gap-3 px-4 py-1.5 text-sm">
                  <span className="w-14 shrink-0 text-right font-bold">{num(i.quantidade)} <span className="text-xs font-normal lowercase text-stone-500">{i.unidade}</span></span>
                  <span className="min-w-0 flex-1"><span className="text-stone-500">{i.produto_codigo}</span> {i.produto_nome}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {!!doDia.length && !selecionados.length && aba !== 'vendas' && <Vazio texto="Nenhum pedido marcado. Marque na aba Vendas." />}
        {!!selecionados.length && (
          <button className="btn-primario w-full" onClick={abrirImpressao}><Icone nome="impressora" /> Imprimir ou enviar</button>
        )}
      </main>

      <Folha aberta={imprimindo} onFechar={() => setImprimindo(false)} titulo="Imprimir carga">
        <div className="space-y-3">
          <div className="space-y-2">
            {(['resumo', 'clientes', 'vendas'] as const).map((r) => (
              <button key={r} type="button" onClick={() => setRelatorio(r)}
                className={'w-full rounded-xl p-3 text-left ring-1 ' + (relatorio === r ? 'bg-marca-700 text-white ring-marca-700' : 'bg-white ring-stone-300')}>
                <span className="block font-bold">{NOME_RELATORIO[r]}</span>
                <span className={'block text-xs ' + (relatorio === r ? 'text-marca-100' : 'text-stone-500')}>
                  {r === 'resumo' ? 'Relatório de carregamento: itens somados em ordem alfabética, com [ ] para ticar.' : r === 'clientes' ? 'Itens de cada cliente, para entregar.' : 'Cada venda com valor e forma de pagamento.'}
                </span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-secundario" onClick={() => void acao('ver')}><Icone nome="pdf" /> Ver PDF</button>
            <button className="btn-secundario" onClick={() => void acao('pdf')}><Icone nome="exportar" /> Enviar PDF</button>
            <button className="btn-secundario col-span-2" disabled={enviando} onClick={() => void acao('termica')}><Icone nome="impressora" /> {enviando ? 'Imprimindo...' : 'Impressora Bluetooth'}</button>
            <button className="btn-secundario col-span-2" onClick={() => void acao('texto')}><Icone nome="whatsapp" /> Enviar texto</button>
          </div>
          {msg && <Aviso tipo={msg.startsWith('Texto') ? 'ok' : 'erro'}>{msg}</Aviso>}
          <p className="text-xs text-stone-500">{t.pedidos} pedido(s) · {t.clientes} cliente(s) · {t.itens} item(ns) · {num(t.volumes)} volume(s)</p>
        </div>
      </Folha>
    </>
  )
}

function Total({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className={'rounded-xl px-2 py-1.5 ' + (destaque ? 'bg-marca-700 text-white' : 'bg-white ring-1 ring-stone-200')}>
      <p className={'text-[11px] ' + (destaque ? 'text-marca-100' : 'text-stone-500')}>{rotulo}</p>
      <p className="text-[13px] font-bold">{valor}</p>
    </div>
  )
}

// Rota no Google Maps com os clientes da carga que têm localização salva
// (o link do Google aceita até 10 pontos; acima disso abre em partes).
function Rota({ grupos }: { grupos: ReturnType<typeof porCliente> }) {
  const pontos = grupos.map((g) => g.cliente).filter(temLocalizacao)
  const sem = grupos.length - pontos.length
  const partes: typeof pontos[] = []
  for (let i = 0; i < pontos.length; i += 10) partes.push(pontos.slice(i, i + 10))
  return (
    <section className="cartao space-y-2">
      <div className="flex items-center gap-2">
        <Icone nome="mapa" className="h-5 w-5 text-marca-700" />
        <p className="flex-1 text-sm"><b>{pontos.length}</b> de {grupos.length} cliente(s) com localização salva</p>
      </div>
      {partes.map((p, i) => (
        <a key={i} className="btn-primario w-full" href={linkRotaGoogle(p)} target="_blank" rel="noreferrer">
          <Icone nome="caminhao" /> Rota no Google Maps{partes.length > 1 ? ` (parte ${i + 1})` : ''}
        </a>
      ))}
      {sem > 0 && <p className="text-xs text-stone-500">{sem} sem localização: o vendedor salva no cadastro do cliente, em Localização para entrega.</p>}
      {pontos.length > 1 && <p className="text-xs text-stone-500">O Google segue a ordem da lista (por nome). Dentro do Maps dá para arrastar as paradas.</p>}
    </section>
  )
}

// Envia a rota (clientes na ordem de entrega) para o motorista. Ele vê só nome,
// endereço, localização e itens, sem preços, e marca cada entrega.
function RotaMotorista({ dia, grupos, perfis, rotas, onMudou }: {
  dia: string; grupos: ReturnType<typeof porCliente>; perfis: Map<string, Perfil>
  rotas: RotaGestor[]; onMudou: () => Promise<void>
}) {
  const motoristas = [...perfis.values()].filter((p) => p.papel === 'motorista' && p.ativo)
  const [aberta, setAberta] = useState(false)
  const [motorista, setMotorista] = useState('')
  const [ordem, setOrdem] = useState<string[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const porId = new Map(grupos.filter((g) => g.cliente).map((g) => [g.cliente!.id, g]))

  function abrir(mot?: string) {
    const m = mot ?? rotas[0]?.motorista_id ?? motoristas[0]?.id ?? ''
    const existente = rotas.find((r) => r.motorista_id === m)
    const ids = [...porId.keys()]
    const naRota = existente ? existente.rota_paradas.map((p) => p.cliente_id).filter((id) => porId.has(id)) : []
    setMotorista(m); setOrdem([...naRota, ...ids.filter((id) => !naRota.includes(id))]); setMsg(null); setAberta(true)
  }
  function mover(i: number, d: number) {
    const o = [...ordem]; const j = i + d
    if (j < 0 || j >= o.length) return
    ;[o[i], o[j]] = [o[j], o[i]]; setOrdem(o)
  }
  async function enviar() {
    if (!motorista) return setMsg({ tipo: 'erro', texto: 'Escolha o motorista.' })
    if (!navigator.onLine) return setMsg({ tipo: 'erro', texto: 'Sem internet. Envie quando tiver sinal.' })
    setOcupado(true); setMsg(null)
    try {
      await enviarRota(dia, motorista, ordem.map((id) => ({ cliente_id: id, pedido_ids: porId.get(id)!.pedidos.map((p) => p.id) })))
      await onMudou()
      setMsg({ tipo: 'ok', texto: `Rota enviada para ${perfis.get(motorista)?.nome ?? 'o motorista'}. Já aparece no celular dele.` })
    } catch (e) { setMsg({ tipo: 'erro', texto: (e as Error).message }) }
    setOcupado(false)
  }
  async function cancelar(r: RotaGestor) {
    if (!confirm(`Tirar a rota de ${perfis.get(r.motorista_id)?.nome ?? 'motorista'}? Ela some do celular dele.`)) return
    try { await cancelarRota(r.id); await onMudou() } catch (e) { alert((e as Error).message) }
  }

  return (
    <section className="cartao space-y-2">
      <div className="flex items-center gap-2">
        <Icone nome="caminhao" className="h-5 w-5 text-marca-700" />
        <p className="flex-1 text-sm font-bold">Rota do motorista</p>
        {!!rotas.length && <button className="text-sm font-semibold text-marca-700" onClick={() => void onMudou()}>Atualizar</button>}
      </div>
      {rotas.map((r) => {
        const f = r.rota_paradas.filter((p) => p.entregue_em).length
        return (
          <div key={r.id} className="flex items-center gap-2 rounded-xl bg-stone-50 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1"><b>{perfis.get(r.motorista_id)?.nome ?? 'Motorista'}</b> · {f} de {r.rota_paradas.length} entregue(s)</span>
            <button className="font-semibold text-marca-700" onClick={() => abrir(r.motorista_id)}>Editar</button>
            <button className="font-semibold text-red-700" onClick={() => void cancelar(r)}>Tirar</button>
          </div>
        )
      })}
      {!motoristas.length
        ? <p className="text-xs text-stone-500">Nenhum motorista liberado. Em Mais &gt; Usuários, mude o perfil da pessoa para Motorista.</p>
        : <button className="btn-secundario w-full" onClick={() => abrir()}><Icone nome="caminhao" /> {rotas.length ? 'Enviar outra rota' : 'Enviar rota para o motorista'}</button>}

      <Folha aberta={aberta} onFechar={() => setAberta(false)} titulo="Enviar rota">
        <div className="space-y-3">
          <select className="campo" value={motorista} onChange={(e) => abrir(e.target.value)}>
            {motoristas.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
          <p className="text-xs text-stone-500">Ordem das entregas (use as setas). O motorista vê nome, endereço, localização e os itens, sem preços.</p>
          <ol className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
            {ordem.map((id, i) => {
              const g = porId.get(id)!
              return (
                <li key={id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="w-6 shrink-0 font-bold text-marca-700">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{rotuloCliente(g.cliente)}{temLocalizacao(g.cliente) ? '' : ' (sem GPS)'}</span>
                  <button className="rounded-lg p-1.5 ring-1 ring-stone-200 disabled:opacity-30" disabled={i === 0} aria-label="Subir" onClick={() => mover(i, -1)}><Icone nome="voltar" className="h-4 w-4 rotate-90" /></button>
                  <button className="rounded-lg p-1.5 ring-1 ring-stone-200 disabled:opacity-30" disabled={i === ordem.length - 1} aria-label="Descer" onClick={() => mover(i, 1)}><Icone nome="voltar" className="h-4 w-4 -rotate-90" /></button>
                </li>
              )
            })}
          </ol>
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <button className="btn-primario w-full" disabled={ocupado || !ordem.length} onClick={() => void enviar()}>
            {ocupado ? 'Enviando...' : `Enviar ${ordem.length} cliente(s) para ${perfis.get(motorista)?.nome ?? 'o motorista'}`}
          </button>
          {rotas.some((r) => r.motorista_id === motorista) && <p className="text-xs text-stone-500">Ele já tem rota deste dia: reenviar atualiza a lista e mantém as entregas já marcadas.</p>}
        </div>
      </Folha>
    </section>
  )
}
