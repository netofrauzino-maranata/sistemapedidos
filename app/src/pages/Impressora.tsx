import { useEffect, useState, type ReactNode } from 'react'
import { Aviso, Cabecalho, Campo, Icone } from '../components/ui'
import { useAuth } from '../lib/auth'
import { db } from '../lib/db'
import { useEmpresa } from '../lib/hooks'
import { cupomTeste, imprimir, lerConfig, rodapeCupom, salvarConfig, type ConfigImpressora } from '../lib/impressora'
import { escolherImpressora, impressoraEscolhida, temImpressaoDireta, versaoChrome } from '../lib/impressoraDireta'
import { supabase } from '../lib/supabase'
import type { Empresa } from '../lib/tipos'

const MODOS = [
  { modo: 'direto', nome: 'Direto, sem outro app', dica: 'Android com Chrome atualizado. Impressora pareada no Bluetooth do celular.' },
  { modo: 'rawbt', nome: 'App RawBT', dica: 'Pelo app RawBT, da Play Store. Use se o direto não funcionar.' },
  { modo: 'bluetooth', nome: 'Impressora BLE', dica: 'Só para impressoras Bluetooth de baixa energia (BLE).' },
] as const

// Configuração da impressora térmica Bluetooth (fica salva só neste celular).
export default function Impressora() {
  const { gestor } = useAuth()
  const empresa = useEmpresa()
  const [c, setC] = useState<ConfigImpressora>(lerConfig())
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [testando, setTestando] = useState(false)
  const [escolhida, setEscolhida] = useState(false)
  useEffect(() => { void impressoraEscolhida().then(setEscolhida) }, [])
  const set = (p: Partial<ConfigImpressora>) => { const n = { ...c, ...p }; setC(n); salvarConfig(n) }

  async function testar() {
    setMsg(null); setTestando(true)
    try { await imprimir(await cupomTeste(c, empresa), c); if (c.modo !== 'rawbt') setMsg({ tipo: 'ok', texto: 'Teste enviado.' }) }
    catch (e) { setMsg({ tipo: 'erro', texto: (e as Error).message }) }
    finally { setTestando(false); void impressoraEscolhida().then(setEscolhida) }
  }

  async function escolher() {
    setMsg(null)
    try { await escolherImpressora(); setEscolhida(true); setMsg({ tipo: 'ok', texto: 'Impressora escolhida. Agora faça o teste de impressão.' }) }
    catch (e) { setMsg({ tipo: 'erro', texto: (e as Error).message }) }
  }

  return (
    <>
      <Cabecalho titulo="Impressora Bluetooth" voltar="/mais" />
      <main className="space-y-3 p-4">
        <section className="cartao space-y-3">
          <h2 className="font-bold">Como conectar</h2>
          <div className="space-y-2">
            {MODOS.map(({ modo: m, nome, dica }) => (
              <button key={m} type="button" onClick={() => set({ modo: m })}
                className={'block w-full rounded-xl p-2.5 text-left ring-1 ' + (c.modo === m ? 'bg-marca-700 text-white ring-marca-700' : 'bg-white ring-stone-300')}>
                <span className="block font-bold">{nome}</span>
                <span className={'block text-xs ' + (c.modo === m ? 'text-marca-100' : 'text-stone-500')}>
                  {dica}
                </span>
              </button>
            ))}
          </div>
          {c.modo === 'direto' && (temImpressaoDireta() ? <>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-stone-600">
              <li>Ligue a impressora e faça o pareamento no <b>Bluetooth do celular</b> (MPT-III: senha 0000).</li>
              <li>Toque em <b>Escolher impressora</b> e selecione ela na lista. Se o Chrome pedir permissão, aceite.</li>
              <li>Toque em <b>Teste de impressão</b>, no fim da tela.</li>
            </ol>
            <button type="button" className="btn-secundario w-full" onClick={() => void escolher()}>
              <Icone nome="impressora" /> {escolhida ? 'Trocar impressora' : 'Escolher impressora'}
            </button>
          </> : <Aviso tipo="erro">Este navegador não imprime direto. No Android, atualize o Google Chrome pela Play Store e abra o app por ele. No iPhone não funciona.</Aviso>)}
          {c.modo === 'direto' && (
            <p className="text-xs text-stone-500">
              Neste celular: Chrome {versaoChrome() ?? 'não encontrado'} · impressão direta {temImpressaoDireta() ? 'disponível' : 'indisponível'} · impressora {escolhida ? 'escolhida' : 'não escolhida'}
            </p>
          )}
          {c.modo === 'rawbt' && (
            <ol className="list-decimal space-y-1 pl-5 text-sm text-stone-600">
              <li>Instale o app <b>RawBT</b> na Play Store (grátis).</li>
              <li>No RawBT, escolha a impressora pareada (ex.: MPT-III).</li>
              <li>Volte aqui e toque em <b>Teste de impressão</b>.</li>
            </ol>
          )}
        </section>

        <section className="cartao divide-y divide-stone-100 py-1">
          <Linha rotulo="Modelo">
            <div className="flex overflow-hidden rounded-xl ring-1 ring-stone-300">
              {([58, 80] as const).map((l) => (
                <button key={l} type="button" onClick={() => set({ largura: l })}
                  className={'px-3 py-2 text-sm font-bold ' + (c.largura === l ? 'bg-marca-700 text-white' : 'bg-white text-stone-600')}>Cupom {l}mm</button>
              ))}
            </div>
          </Linha>
          <Linha rotulo="Imprimir logo"><SimNao v={c.logo} on={(x) => set({ logo: x })} /></Linha>
          <Linha rotulo="Código de barras dos produtos"><SimNao v={c.codigoBarras} on={(x) => set({ codigoBarras: x })} /></Linha>
          <Linha rotulo="Imprimir QR Code"><SimNao v={c.qr} on={(x) => set({ qr: x })} /></Linha>
          {c.qr && <>
            <Linha rotulo="QR Code no topo"><SimNao v={c.qrTopo} on={(x) => set({ qrTopo: x })} /></Linha>
            <div className="py-2.5">
              <Campo rotulo="Conteúdo do QR Code (chave PIX, link, WhatsApp...)">
                <input className="campo" value={c.qrTexto} onChange={(e) => set({ qrTexto: e.target.value })} />
              </Campo>
            </div>
          </>}
          <Linha rotulo="Avançar linhas após imprimir">
            <input className="campo w-20 text-center" inputMode="numeric" value={c.avancar} onChange={(e) => set({ avancar: Math.min(15, Number(e.target.value) || 0) })} />
          </Linha>
          <Linha rotulo="Número de cópias">
            <input className="campo w-20 text-center" inputMode="numeric" value={c.copias} onChange={(e) => set({ copias: Math.min(5, Math.max(1, Number(e.target.value) || 1)) })} />
          </Linha>
        </section>

        {gestor && empresa && <MensagemCupom empresa={empresa} cfg={c} />}

        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <button className="btn-primario w-full" disabled={testando} onClick={() => void testar()}><Icone nome="impressora" /> {testando ? 'Imprimindo...' : 'Teste de impressão'}</button>
        <p className="text-center text-xs text-stone-500">As opções da impressora ficam salvas só neste celular.</p>
      </main>
    </>
  )
}

// Mensagem do fim do cupom: fica no banco e vale para todos os celulares. Só o gestor altera.
function MensagemCupom({ empresa, cfg }: { empresa: Empresa; cfg: ConfigImpressora }) {
  const [texto, setTexto] = useState(() => rodapeCupom(empresa, cfg))
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  async function salvar() {
    setMsg(null)
    if (!navigator.onLine) return setMsg({ tipo: 'erro', texto: 'Sem internet. Conecte para salvar a mensagem.' })
    setSalvando(true)
    const { data, error } = await supabase.from('empresa').update({ rodape_cupom: texto.trimEnd() }).eq('id', 1).select().single()
    setSalvando(false)
    if (error) return setMsg({ tipo: 'erro', texto: error.message })
    await db.empresa.put(data as Empresa)
    setMsg({ tipo: 'ok', texto: 'Mensagem salva. Os outros celulares recebem ao sincronizar.' })
  }

  return (
    <section className="cartao space-y-3">
      <Campo rotulo="Mensagem no fim do cupom" dica="Cada linha sai como você digitar, centralizada. Em branco: não imprime mensagem.">
        <textarea className="campo" rows={4} value={texto} onChange={(e) => { setTexto(e.target.value); setMsg(null) }} />
      </Campo>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <button type="button" className="btn-secundario w-full" disabled={salvando} onClick={() => void salvar()}><Icone nome="ok" /> {salvando ? 'Salvando...' : 'Salvar mensagem'}</button>
    </section>
  )
}

function SimNao({ v, on }: { v: boolean; on: (x: boolean) => void }) {
  return (
    <div className="flex overflow-hidden rounded-xl ring-1 ring-stone-300">
      {[true, false].map((x) => (
        <button key={String(x)} type="button" onClick={() => on(x)}
          className={'w-14 py-2 text-sm font-bold ' + (v === x ? 'bg-marca-700 text-white' : 'bg-white text-stone-600')}>{x ? 'Sim' : 'Não'}</button>
      ))}
    </div>
  )
}
function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return <div className="flex items-center justify-between gap-3 py-2.5"><span className="font-medium">{rotulo}</span>{children}</div>
}

