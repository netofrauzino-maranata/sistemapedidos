import { useCallback, useEffect, useState } from 'react'
import { AvisoVersao } from '../components/AvisoVersao'
import { CartaoLayout } from '../components/LayoutLoja'
import { TrocarSenha } from '../components/TrocarSenha'
import { Aviso, Cabecalho, Folha, Icone, Vazio } from '../components/ui'
import { useAuth } from '../lib/auth'
import { data, dataHora, num } from '../lib/formato'
import {
  linkGoogleEndereco, linkGoogleMaps, linkRotaGoogle, linkWaze, linkWazeEndereco, pegarPosicao,
} from '../lib/mapa'
import {
  atualizarRotas, entregasPendentes, enderecoTexto, localizacaoLocal, marcarLocal, rotasLocais, ultimaAtualizacao,
  type ClienteRota, type Parada, type Rota,
} from '../lib/rota'

// Tela única do MOTORISTA: a rota que o gestor enviou, com o check de entrega
// de cada cliente e a localização (Google Maps, Waze ou copiar). Sem preços.

const nome = (c: ClienteRota) => c.nome_fantasia || c.razao_social
const temGps = (c: ClienteRota): c is ClienteRota & { latitude: number; longitude: number } => c.latitude != null && c.longitude != null

function escolherRota(rotas: Rota[]) {
  return rotas.find((r) => r.paradas.some((p) => !p.entregue_em)) ?? rotas[0]
}

export default function Motorista() {
  const { perfil, session, sair } = useAuth()
  const uid = session?.user.id ?? ''
  const [rotas, setRotas] = useState<Rota[]>(() => rotasLocais())
  const [rotaId, setRotaId] = useState<string | null>(() => escolherRota(rotasLocais())?.id ?? null)
  const [aberta, setAberta] = useState<Parada | null>(null)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState('')
  const [, forcar] = useState(0)

  const recarregarLocal = useCallback(() => {
    const r = rotasLocais()
    setRotas(r)
    setRotaId((atual) => (atual && r.some((x) => x.id === atual) ? atual : escolherRota(r)?.id ?? null))
    setAberta((a) => (a ? r.flatMap((x) => x.paradas).find((p) => p.id === a.id) ?? null : null))
  }, [])

  const atualizar = useCallback(async () => {
    if (!uid) return
    setAtualizando(true); setErro('')
    try { await atualizarRotas(uid) } catch (e) { setErro((e as Error).message) }
    setAtualizando(false); recarregarLocal(); forcar((n) => n + 1)
  }, [uid, recarregarLocal])

  useEffect(() => {
    void atualizar()
    const on = () => void atualizar()
    const vis = () => { if (document.visibilityState === 'visible') void atualizar() }
    window.addEventListener('online', on)
    document.addEventListener('visibilitychange', vis)
    const t = setInterval(on, 2 * 60 * 1000)
    return () => { window.removeEventListener('online', on); document.removeEventListener('visibilitychange', vis); clearInterval(t) }
  }, [atualizar])

  function marcar(p: Parada, entregue: boolean) {
    if (!entregue && !confirm(`Desmarcar a entrega de ${nome(p.cliente)}?`)) return
    marcarLocal(p.id, entregue)
    recarregarLocal()
    void atualizar()
  }

  const rota = rotas.find((r) => r.id === rotaId)
  const feitas = rota?.paradas.filter((p) => p.entregue_em).length ?? 0
  const total = rota?.paradas.length ?? 0
  const pendentes = entregasPendentes()
  const ultimo = ultimaAtualizacao()

  return (
    <div className="min-h-full bg-fundo pb-8">
      <AvisoVersao />
      <Cabecalho titulo="Minhas entregas" logo
        acao={<button className="rounded-full p-2 hover:bg-white/10" aria-label="Atualizar" disabled={atualizando} onClick={() => void atualizar()}>
          <Icone nome="sync" className={atualizando ? 'h-5 w-5 animate-spin' : 'h-5 w-5'} />
        </button>} />
      <main className="space-y-3 p-4">
        <p className="text-sm text-stone-500">
          Olá, <b className="text-stone-700">{perfil?.nome?.split(' ')[0]}</b>.{' '}
          {!navigator.onLine ? 'Sem internet: pode marcar as entregas normalmente, elas vão quando o sinal voltar.'
            : ultimo ? `Atualizado em ${dataHora(ultimo)}.` : ''}
          {pendentes > 0 && <span className="font-semibold text-amber-700"> {pendentes} marcação(ões) aguardando internet.</span>}
        </p>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}

        {rotas.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {rotas.map((r) => {
              const f = r.paradas.filter((p) => p.entregue_em).length
              return (
                <button key={r.id} onClick={() => setRotaId(r.id)}
                  className={'shrink-0 rounded-full px-4 py-2 text-sm font-bold ring-1 ' + (r.id === rotaId ? 'bg-marca-700 text-white ring-marca-700' : 'bg-white text-stone-600 ring-stone-300')}>
                  Carga {data(r.dia)} · {f}/{r.paradas.length}
                </button>
              )
            })}
          </div>
        )}

        {!rota && <Vazio texto={atualizando ? 'Buscando sua rota...' : 'Nenhuma rota para você agora. Quando o gestor enviar, ela aparece aqui.'} />}

        {rota && <>
          <section className="cartao space-y-2">
            <div className="flex items-center justify-between">
              <p className="font-bold">Carga de {data(rota.dia)}</p>
              <p className={'text-sm font-bold ' + (feitas === total ? 'text-emerald-700' : 'text-marca-700')}>
                {feitas === total ? 'Tudo entregue' : `${feitas} de ${total} entregue(s)`}
              </p>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-stone-200">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${total ? (feitas / total) * 100 : 0}%` }} />
            </div>
            {rota.observacao && <p className="text-sm text-stone-600">{rota.observacao}</p>}
            <RotaMaps paradas={rota.paradas.filter((p) => !p.entregue_em)} />
          </section>

          {rota.paradas.map((p) => {
            const ok = !!p.entregue_em
            const volumes = p.itens.reduce((s, i) => s + Number(i.quantidade), 0)
            return (
              <div key={p.id} className={'cartao flex items-center gap-3 p-3 ' + (ok ? 'bg-emerald-50 ring-1 ring-emerald-200' : '')}>
                <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setAberta(p)}>
                  <span className={'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ' + (ok ? 'bg-emerald-600 text-white' : 'bg-marca-100 text-marca-700')}>
                    {ok ? <Icone nome="ok" /> : p.ordem}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={'block truncate font-semibold ' + (ok ? 'text-stone-500' : '')}>{nome(p.cliente)}</span>
                    <span className="block truncate text-xs text-stone-500">
                      {[p.cliente.bairro, p.cliente.cidade].filter(Boolean).join(' · ') || 'Sem endereço'} · {num(volumes)} vol.
                      {!temGps(p.cliente) && ' · sem GPS'}
                    </span>
                    {ok && <span className="block text-xs font-semibold text-emerald-700">Entregue {dataHora(p.entregue_em)}</span>}
                  </span>
                </button>
                <button onClick={() => marcar(p, !ok)} aria-label={ok ? 'Desmarcar entrega' : 'Marcar como entregue'}
                  className={'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ring-2 ' + (ok ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-white text-stone-300 ring-stone-300')}>
                  <Icone nome="ok" className="h-7 w-7" />
                </button>
              </div>
            )
          })}
        </>}

        <div className="space-y-2 pt-4">
          <TrocarSenha />
          <button className="btn-perigo w-full" onClick={() => void sair()}><Icone nome="sair" /> Sair</button>
          <p className="text-center text-xs text-stone-400">Maranata Pedidos · motorista · versão {__VERSAO__}</p>
        </div>
      </main>

      <Folha aberta={!!aberta} onFechar={() => setAberta(null)} titulo={aberta ? `${aberta.ordem}. ${nome(aberta.cliente)}` : ''}>
        {aberta && <DetalheParada p={aberta} onMarcar={(v) => marcar(aberta, v)}
          onLocal={(l) => { localizacaoLocal(aberta.cliente.id, l); recarregarLocal(); void atualizar() }} />}
      </Folha>
    </div>
  )
}

// Rota no Google Maps com os clientes que faltam, na ordem do gestor (até 10 por link).
function RotaMaps({ paradas }: { paradas: Parada[] }) {
  const pontos = paradas.map((p) => p.cliente).filter(temGps)
  if (!pontos.length) return null
  const partes: typeof pontos[] = []
  for (let i = 0; i < pontos.length; i += 10) partes.push(pontos.slice(i, i + 10))
  return <>
    {partes.map((p, i) => (
      <a key={i} className="btn-primario w-full" href={linkRotaGoogle(p)} target="_blank" rel="noreferrer">
        <Icone nome="caminhao" /> Rota dos que faltam no Google Maps{partes.length > 1 ? ` (parte ${i + 1})` : ''}
      </a>
    ))}
    {pontos.length < paradas.length && <p className="text-xs text-stone-500">{paradas.length - pontos.length} cliente(s) sem GPS ficam fora da rota: abra pelo endereço.</p>}
  </>
}

function DetalheParada({ p, onMarcar, onLocal }: {
  p: Parada; onMarcar: (entregue: boolean) => void
  onLocal: (l: { latitude: number; longitude: number; precisao: number | null }) => void
}) {
  const c = p.cliente
  const end = enderecoTexto(c)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro' | 'info'; texto: string } | null>(null)
  const [gps, setGps] = useState(false)
  const ok = !!p.entregue_em
  const fone = (c.whatsapp || c.telefone || '').replace(/\D/g, '')

  async function copiar(texto: string, oque: string) {
    try { await navigator.clipboard.writeText(texto); setMsg({ tipo: 'ok', texto: `${oque} copiado.` }) }
    catch { setMsg({ tipo: 'erro', texto: 'Não foi possível copiar neste celular.' }) }
  }
  async function salvarGps() {
    if (!confirm('Você está na porta deste cliente agora? A localização dele vai ser salva com o GPS do seu celular.')) return
    setGps(true); setMsg({ tipo: 'info', texto: 'Pegando o GPS...' })
    try {
      const pos = await pegarPosicao()
      onLocal(pos)
      setMsg({ tipo: 'ok', texto: `Localização salva${pos.precisao ? ` (precisão de uns ${pos.precisao} m)` : ''}.` })
    } catch (e) { setMsg({ tipo: 'erro', texto: (e as Error).message }) }
    setGps(false)
  }

  return (
    <div className="space-y-3">
      {c.nome_fantasia && c.razao_social !== c.nome_fantasia && <p className="-mt-2 text-sm text-stone-500">{c.razao_social}</p>}
      <div className="rounded-xl bg-stone-50 p-3 text-sm">
        <p className="font-semibold">{end || 'Endereço não cadastrado'}</p>
        {c.contato && <p className="text-stone-500">Contato: {c.contato}</p>}
        {p.pedidos.length > 0 && <p className="text-stone-500">Pedido(s): {p.pedidos.map((n) => '#' + n).join(', ')}</p>}
      </div>

      {temGps(c) ? (
        <div className="grid grid-cols-2 gap-2">
          <a className="btn-primario" href={linkGoogleMaps(c.latitude, c.longitude)} target="_blank" rel="noreferrer"><Icone nome="mapa" /> Google Maps</a>
          <a className="btn-primario" href={linkWaze(c.latitude, c.longitude)} target="_blank" rel="noreferrer"><Icone nome="caminhao" /> Waze</a>
          <button className="btn-secundario" onClick={() => void copiar(linkGoogleMaps(c.latitude, c.longitude), 'Link da localização')}>Copiar localização</button>
          <button className="btn-secundario" disabled={!end} onClick={() => void copiar(end, 'Endereço')}>Copiar endereço</button>
        </div>
      ) : (
        <>
          <Aviso tipo="alerta">Este cliente ainda não tem localização (GPS) salva. Abra pelo endereço ou, quando chegar lá, salve a localização.</Aviso>
          <div className="grid grid-cols-2 gap-2">
            <a className={'btn-secundario' + (end ? '' : ' pointer-events-none opacity-50')} href={linkGoogleEndereco(end)} target="_blank" rel="noreferrer"><Icone nome="mapa" /> Google Maps</a>
            <a className={'btn-secundario' + (end ? '' : ' pointer-events-none opacity-50')} href={linkWazeEndereco(end)} target="_blank" rel="noreferrer"><Icone nome="caminhao" /> Waze</a>
            <button className="btn-secundario col-span-2" disabled={!end} onClick={() => void copiar(end, 'Endereço')}>Copiar endereço</button>
          </div>
          <button className="btn-secundario w-full" disabled={gps} onClick={() => void salvarGps()}><Icone nome="mapa" /> Estou no cliente: salvar localização</button>
        </>
      )}

      {fone && (
        <div className="grid grid-cols-2 gap-2">
          <a className="btn-secundario" href={`tel:${fone}`}>Ligar</a>
          <a className="btn-secundario" href={`https://wa.me/${fone.length <= 11 ? '55' + fone : fone}`} target="_blank" rel="noreferrer"><Icone nome="whatsapp" /> WhatsApp</a>
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

      <CartaoLayout clienteId={c.id} className="rounded-xl p-3 ring-1 ring-stone-200" />

      {p.itens.length > 0 && (
        <div>
          <p className="rotulo">O que entregar</p>
          <ul className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
            {p.itens.map((i) => (
              <li key={i.codigo + i.nome} className="flex gap-3 px-3 py-2 text-sm">
                <span className="w-16 shrink-0 text-right font-bold">{num(i.quantidade)} <span className="text-xs font-normal lowercase text-stone-500">{i.unidade}</span></span>
                <span className="min-w-0 flex-1">{i.nome}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <button className={ok ? 'btn-secundario w-full' : 'btn-primario w-full bg-emerald-600 hover:bg-emerald-700'} onClick={() => onMarcar(!ok)}>
        <Icone nome="ok" /> {ok ? `Entregue ${dataHora(p.entregue_em)} · desmarcar` : 'Marcar como entregue'}
      </button>
    </div>
  )
}
