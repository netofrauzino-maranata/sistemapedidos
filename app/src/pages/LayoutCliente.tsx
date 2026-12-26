import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { FotoLayout, useLayouts, VisorLayout } from '../components/LayoutLoja'
import { useOnline } from '../components/Layout'
import { Aviso, Cabecalho, Campo, Folha, Icone, Vazio } from '../components/ui'
import { useAuth } from '../lib/auth'
import { db } from '../lib/db'
import { data } from '../lib/formato'
import { nomeCliente } from '../lib/hooks'
import { alterarLayout, incluirFotoLayout, moverLayout, trocarFotoLayout } from '../lib/layout'
import { sincronizar } from '../lib/sync'
import type { LayoutFoto } from '../lib/tipos'

const SUGESTOES = ['Prateleira A', 'Prateleira B', 'Prateleira C', 'Prateleira D', 'Ponta de gôndola', 'Expositor', 'Balcão / caixa', 'Display']

// Galeria do layout de um cliente. O gestor fotografa e organiza; o vendedor só consulta.
export default function LayoutCliente() {
  const { id } = useParams()
  const { gestor } = useAuth()
  const online = useOnline()
  const cliente = useLiveQuery(() => db.clientes.get(id!), [id])
  const fotos = useLayouts(id)
  const [aberta, setAberta] = useState<number | null>(null)
  const [editando, setEditando] = useState<string | null>(null)
  const [preparando, setPreparando] = useState(false)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const camera = useRef<HTMLInputElement>(null)
  const galeria = useRef<HTMLInputElement>(null)

  async function incluir(lista: FileList | null) {
    const arquivos = [...(lista ?? [])]
    if (!arquivos.length) return
    setMsg(null); setPreparando(true)
    let ultima: LayoutFoto | null = null
    let feitas = 0
    try {
      for (const a of arquivos) { ultima = await incluirFotoLayout(id!, a); feitas++ }
      if (feitas === 1 && ultima) setEditando(ultima.id) // já salva; abre para dar o nome certo
      else setMsg({ tipo: 'ok', texto: `${feitas} fotos salvas. Toque em Editar para pôr o nome de cada prateleira.` })
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `${feitas ? feitas + ' foto(s) salva(s), mas uma falhou. ' : ''}${(e as Error).message}` })
    }
    setPreparando(false)
    void sincronizar()
  }

  const pendentes = fotos.filter((f) => f._sync === 'pendente').length
  const emEdicao = fotos.find((f) => f.id === editando)

  return (
    <>
      <Cabecalho titulo="Layout da loja" voltar />
      <main className="space-y-3 p-4">
        <div>
          <p className="text-lg font-bold">{cliente ? nomeCliente(cliente) : ''}</p>
          <p className="text-sm text-stone-500">{gestor
            ? 'Fotografe cada prateleira do jeito que ela deve ficar. O vendedor e o motorista usam como modelo.'
            : 'Deixe cada prateleira igual à foto.'}</p>
        </div>

        {gestor && (
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-primario px-2" disabled={preparando} onClick={() => camera.current?.click()}><Icone nome="camera" /> {preparando ? 'Salvando...' : 'Tirar foto'}</button>
            <button className="btn-secundario px-2" disabled={preparando} onClick={() => galeria.current?.click()}><Icone nome="mais" /> Da galeria</button>
            <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Tirar foto"
              onChange={(e) => { void incluir(e.target.files).finally(() => { if (camera.current) camera.current.value = '' }) }} />
            <input ref={galeria} type="file" accept="image/*" multiple className="hidden" aria-label="Escolher da galeria"
              onChange={(e) => { void incluir(e.target.files).finally(() => { if (galeria.current) galeria.current.value = '' }) }} />
          </div>
        )}
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {pendentes > 0 && <Aviso tipo="alerta">{pendentes} foto(s) aguardando envio.{online ? '' : ' Sem internet agora: vão sozinhas quando o sinal voltar.'}</Aviso>}

        {!fotos.length && <Vazio texto={gestor ? 'Nenhuma foto ainda. Tire a primeira.' : 'O gestor ainda não fotografou o layout deste cliente.'} />}

        {fotos.map((f, n) => (
          <article key={f.id} className="cartao overflow-hidden p-0">
            <button type="button" className="block w-full" onClick={() => setAberta(n)} aria-label={`Ver ${f.titulo} em tela cheia`}>
              <FotoLayout caminho={f.caminho} alt={f.titulo} className="h-64 w-full object-cover" />
            </button>
            <div className="space-y-2 p-3">
              <div>
                <p className="font-bold">{f.titulo || 'Sem nome'}</p>
                {f.observacao && <p className="whitespace-pre-line text-sm text-stone-600">{f.observacao}</p>}
                <p className="text-xs text-stone-500">Foto de {data(f.fotografado_em)}</p>
                {f._sync === 'erro' && <p className="text-xs font-semibold text-red-700">Não enviada: {f._erro}</p>}
              </div>
              {gestor && (
                <div className="flex gap-2">
                  <button className="btn-secundario flex-1 py-2 text-sm" onClick={() => setEditando(f.id)}><Icone nome="editar" className="h-4 w-4" /> Editar</button>
                  <button className="btn-secundario px-3 py-2" disabled={n === 0} aria-label="Subir" onClick={() => void moverLayout(id!, f.id, -1).then(() => sincronizar())}><Icone nome="voltar" className="h-4 w-4 rotate-90" /></button>
                  <button className="btn-secundario px-3 py-2" disabled={n === fotos.length - 1} aria-label="Descer" onClick={() => void moverLayout(id!, f.id, 1).then(() => sincronizar())}><Icone nome="voltar" className="h-4 w-4 -rotate-90" /></button>
                </div>
              )}
            </div>
          </article>
        ))}
      </main>

      {aberta !== null && <VisorLayout fotos={fotos} inicio={aberta} onFechar={() => setAberta(null)} />}
      <Folha aberta={!!emEdicao} onFechar={() => setEditando(null)} titulo="Dados da foto">
        {emEdicao && <EditarFoto key={emEdicao.id} f={emEdicao} onFechar={() => setEditando(null)} />}
      </Folha>
    </>
  )
}

function EditarFoto({ f, onFechar }: { f: LayoutFoto; onFechar: () => void }) {
  const [titulo, setTitulo] = useState(f.titulo)
  const [obs, setObs] = useState(f.observacao ?? '')
  const [trocando, setTrocando] = useState(false)
  const [erro, setErro] = useState('')

  async function salvar() {
    await alterarLayout(f.id, { titulo: titulo.trim(), observacao: obs.trim() || null })
    void sincronizar(); onFechar()
  }
  async function trocar(arq?: File) {
    if (!arq) return
    setTrocando(true); setErro('')
    try { await trocarFotoLayout(f, arq); void sincronizar() } catch (e) { setErro((e as Error).message) }
    setTrocando(false)
  }
  async function remover() {
    if (!confirm(`Remover a foto "${f.titulo || 'Sem nome'}" do layout deste cliente?`)) return
    await alterarLayout(f.id, { ativo: false })
    void sincronizar(); onFechar()
  }

  return (
    <div className="space-y-3">
      <FotoLayout caminho={f.caminho} alt={f.titulo} className="h-48 w-full rounded-xl object-cover" />
      <Campo rotulo="Onde fica"><input className="campo" maxLength={80} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Prateleira A" /></Campo>
      <div className="flex flex-wrap gap-2">
        {SUGESTOES.map((s) => (
          <button key={s} type="button" onClick={() => setTitulo(s)}
            className={'rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ' + (titulo === s ? 'bg-marca-700 text-white ring-marca-700' : 'bg-white text-stone-600 ring-stone-300')}>{s}</button>
        ))}
      </div>
      <Campo rotulo="Como montar (opcional)"><textarea className="campo" rows={3} maxLength={1000} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: peta tradicional na altura dos olhos, 4 frentes" /></Campo>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <button className="btn-primario w-full" onClick={() => void salvar()}><Icone nome="ok" /> Salvar</button>
      <div className="grid grid-cols-2 gap-2">
        <label className="btn-secundario cursor-pointer text-sm"><Icone nome="camera" className="h-4 w-4" /> {trocando ? 'Trocando...' : 'Trocar foto'}
          <input type="file" accept="image/*" className="hidden" disabled={trocando} onChange={(e) => { void trocar(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        <button className="btn-perigo text-sm" onClick={() => void remover()}><Icone nome="lixo" className="h-4 w-4" /> Remover</button>
      </div>
    </div>
  )
}
