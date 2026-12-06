import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useOnline } from '../components/Layout'
import { Aviso, Busca, Cabecalho, Folha, Icone, Vazio } from '../components/ui'
import { arred, brl, data, dataHora, hojeISO, normalizar } from '../lib/formato'
import { ehCliente, nomeCliente, useClientesMapa, useEmpresa, useFormas } from '../lib/hooks'
import { abrirPdf, compartilharPdf, pdfRelatorio, type LinhaRelatorio } from '../lib/pdf'
import { supabase } from '../lib/supabase'
import ResumoReceber from './ContasReceberResumo'

// Contas a receber (só gestor). Os títulos nascem sozinhos dos pedidos de
// venda (uma parcela por prazo da condição); trocas não geram. Aqui o gestor
// dá baixa (total, parcial ou de vários de uma vez), estorna, cancela e lança
// título avulso. Lê direto do servidor (precisa de internet).

export interface Titulo {
  id: string; numero: string; cliente_id: string; pedido_id: string | null; pedido_numero: number | null
  parcela: number; parcelas: number; emissao: string; vencimento: string; valor: number
  forma_pagamento_id: string | null; origem: string; observacao: string | null; ativo: boolean
  cliente_codigo: number | null; cliente_nome: string; cliente_fantasia: string | null
  abatido: number; recebido: number; ultima_baixa: string | null; saldo: number
  situacao: 'aberto' | 'vencido' | 'pago' | 'cancelado'
}
interface Recebimento {
  id: string; data: string; valor: number; desconto: number; juros: number
  forma_pagamento_id: string | null; observacao: string | null; estornado: boolean; criado_em: string
}

type Aba = 'resumo' | 'aberto' | 'vencido' | 'pago'

function diasAtras(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n)
  return d.toLocaleDateString('en-CA')
}
const diasDeAtraso = (venc: string) =>
  Math.max(0, Math.round((new Date(hojeISO() + 'T12:00:00').getTime() - new Date(venc + 'T12:00:00').getTime()) / 86400000))
const nomeTit = (t: Titulo) => t.cliente_fantasia || t.cliente_nome
const valorNum = (v: string) => Number((v || '0').replace(/\./g, '').replace(',', '.')) || 0
const valorTxt = (v: number) => v.toFixed(2).replace('.', ',')

export default function ContasReceber() {
  const online = useOnline()
  const [params] = useSearchParams()
  const empresa = useEmpresa()
  const formas = useFormas()
  const [aba, setAba] = useState<Aba>('aberto')
  const [q, setQ] = useState('')
  const [clienteFiltro, setClienteFiltro] = useState<string | null>(params.get('cliente'))
  const [de, setDe] = useState(diasAtras(30))
  const [vencDe, setVencDe] = useState('')
  const [vencAte, setVencAte] = useState('')
  const [lista, setLista] = useState<Titulo[] | null>(null)
  const [erro, setErro] = useState('')
  const [aberto, setAberto] = useState<Titulo | null>(null)
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [baixaLote, setBaixaLote] = useState(false)
  const [novo, setNovo] = useState(false)
  const [versao, setVersao] = useState(0)
  const recarregar = useCallback(() => setVersao((v) => v + 1), [])

  useEffect(() => {
    if (aba === 'resumo') return
    let ativo = true
    setErro('')
    let consulta = supabase.from('vw_contas_receber').select('*').eq('ativo', true)
    consulta = aba === 'pago' ? consulta.eq('situacao', 'pago').gte('ultima_baixa', de) : consulta.gt('saldo', 0)
    void consulta.order('vencimento').order('numero').then(({ data: d, error }) => {
      if (!ativo) return
      if (error) setErro(online ? error.message : 'Sem internet. Contas a receber precisa de conexão.')
      else setLista((d ?? []) as Titulo[])
    })
    return () => { ativo = false }
  }, [aba, de, online, versao])

  useEffect(() => setMarcados(new Set()), [aba, versao])

  const t = normalizar(q)
  const visiveis = useMemo(() => (lista ?? []).filter((x) =>
    (aba !== 'vencido' || x.situacao === 'vencido') &&
    (!clienteFiltro || x.cliente_id === clienteFiltro) &&
    (aba === 'pago' || ((!vencDe || x.vencimento >= vencDe) && (!vencAte || x.vencimento <= vencAte))) &&
    (!t || normalizar(`${x.numero} ${x.cliente_codigo} ${x.cliente_nome} ${x.cliente_fantasia ?? ''} ${x.pedido_numero ?? ''}`).includes(t)),
  ), [lista, aba, clienteFiltro, t, vencDe, vencAte])

  const totalAberto = (aba === 'pago' ? [] : lista ?? []).reduce((s, x) => s + Number(x.saldo), 0)
  const totalVencido = (lista ?? []).filter((x) => x.situacao === 'vencido').reduce((s, x) => s + Number(x.saldo), 0)
  const somaVisiveis = visiveis.reduce((s, x) => s + Number(aba === 'pago' ? x.recebido : x.saldo), 0)
  const selecionados = visiveis.filter((x) => marcados.has(x.id))
  const nomeFiltro = clienteFiltro ? visiveis[0] ? nomeTit(visiveis[0]) : 'Cliente' : null

  const marcar = (id: string) => setMarcados((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n })

  function gerarPdf() {
    const porCliente = new Map<string, Titulo[]>()
    visiveis.forEach((x) => porCliente.set(x.cliente_id, [...(porCliente.get(x.cliente_id) ?? []), x]))
    const linhas: LinhaRelatorio[] = []
    ;[...porCliente.values()].sort((a, b) => nomeTit(a[0]).localeCompare(nomeTit(b[0]))).forEach((ts) => {
      const soma = ts.reduce((s, x) => s + Number(aba === 'pago' ? x.recebido : x.saldo), 0)
      linhas.push({ grupo: [`${ts[0].cliente_codigo ?? ''} ${nomeTit(ts[0])}`, '', '', '', '', brl(soma)] })
      ts.forEach((x) => linhas.push([x.numero, data(x.emissao), data(x.vencimento),
        x.situacao === 'vencido' ? `${diasDeAtraso(x.vencimento)} dia(s)` : aba === 'pago' ? data(x.ultima_baixa) : '',
        brl(x.valor), brl(aba === 'pago' ? x.recebido : x.saldo)]))
    })
    const titulo = aba === 'pago' ? 'Contas recebidas' : aba === 'vencido' ? 'Contas vencidas' : 'Contas a receber'
    return pdfRelatorio({
      empresa, titulo, subtitulo: `Posição de ${dataHora(new Date().toISOString())}${aba === 'pago' ? ` · baixas desde ${data(de)}` : ''}`,
      cabecalho: ['Título', 'Emissão', 'Vencimento', aba === 'pago' ? 'Pago em' : 'Atraso', 'Valor', aba === 'pago' ? 'Recebido' : 'Saldo'],
      linhas, direita: [4, 5],
      totais: [['Títulos', String(visiveis.length)], ['Clientes', String(porCliente.size)], [aba === 'pago' ? 'Recebido' : 'Em aberto', brl(somaVisiveis)]],
    })
  }

  return (
    <>
      <Cabecalho titulo="Contas a receber" voltar="/mais"
        acao={<button className="btn bg-destaque px-3 py-1.5 text-sm text-stone-900" onClick={() => setNovo(true)}><Icone nome="mais" className="h-4 w-4" /> Título</button>} />
      <main className="space-y-3 p-4">
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-stone-100 p-1 text-sm font-semibold">
          {([['resumo', 'Resumo'], ['aberto', 'Em aberto'], ['vencido', 'Vencidos'], ['pago', 'Recebidos']] as [Aba, string][]).map(([k, n]) => (
            <button key={k} className={'rounded-lg py-2 ' + (aba === k ? 'bg-white text-marca-700 shadow-sm' : 'text-stone-500')} onClick={() => setAba(k)}>{n}</button>
          ))}
        </div>
        {aba === 'resumo' && <ResumoReceber key={versao} onAbrirTitulo={setAberto} />}
        {aba !== 'resumo' && <>
        {aba !== 'pago' && lista && (
          <div className="grid grid-cols-2 gap-2">
            <div className="cartao p-3"><p className="text-xs text-stone-500">Em aberto</p><p className="text-lg font-bold">{brl(totalAberto)}</p></div>
            <div className="cartao p-3"><p className="text-xs text-stone-500">Vencido</p><p className="text-lg font-bold text-red-700">{brl(totalVencido)}</p></div>
          </div>
        )}
        {aba === 'pago' && (
          <label className="block text-xs text-stone-500">Baixas desde<input type="date" className="campo" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /></label>
        )}
        {aba !== 'pago' && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-stone-500">Vencimento de<input type="date" className="campo" value={vencDe} onChange={(e) => setVencDe(e.target.value)} /></label>
            <label className="text-xs text-stone-500">até<input type="date" className="campo" value={vencAte} onChange={(e) => setVencAte(e.target.value)} /></label>
          </div>
        )}
        <Busca valor={q} onChange={setQ} placeholder="Cliente, código, título ou pedido" />
        {clienteFiltro && (
          <Aviso>Só do cliente {nomeFiltro}. <button className="font-semibold underline" onClick={() => setClienteFiltro(null)}>Ver todos</button></Aviso>
        )}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        {!lista && !erro && <p className="text-center text-sm text-stone-500">Carregando...</p>}
        {lista && (
          <div className="flex items-center justify-between text-xs text-stone-500">
            <span>{visiveis.length} título(s) · {brl(somaVisiveis)}</span>
            {aba !== 'pago' && visiveis.length > 0 && (
              <button className="font-semibold text-marca-700" onClick={() => setMarcados(selecionados.length === visiveis.length ? new Set() : new Set(visiveis.map((x) => x.id)))}>
                {selecionados.length === visiveis.length ? 'Desmarcar todos' : 'Marcar todos'}
              </button>
            )}
          </div>
        )}
        {lista && !visiveis.length && <Vazio texto={aba === 'pago' ? 'Nenhuma baixa neste período.' : 'Nenhum título em aberto.'} />}

        <ul className="space-y-2">
          {visiveis.map((x) => (
            <li key={x.id} className={'cartao flex items-center gap-3 p-3 ' + (marcados.has(x.id) ? 'ring-2 ring-marca-500' : '')}>
              {aba !== 'pago' && (
                <input type="checkbox" className="h-5 w-5 shrink-0 accent-marca-700" checked={marcados.has(x.id)} onChange={() => marcar(x.id)} aria-label="Marcar" />
              )}
              <button className="min-w-0 flex-1 text-left" onClick={() => setAberto(x)}>
                <p className="truncate font-semibold"><span className="text-stone-500">{x.cliente_codigo}</span> {nomeTit(x)}</p>
                <p className="text-xs text-stone-500">
                  Título {x.numero} · venc. {data(x.vencimento)}
                  {x.situacao === 'vencido' && <span className="font-semibold text-red-700"> · {diasDeAtraso(x.vencimento)} dia(s) de atraso</span>}
                  {aba === 'pago' && x.ultima_baixa && <> · pago em {data(x.ultima_baixa)}</>}
                </p>
              </button>
              <div className="shrink-0 text-right">
                <p className={'font-bold ' + (x.situacao === 'vencido' ? 'text-red-700' : '')}>{brl(aba === 'pago' ? x.recebido : x.saldo)}</p>
                {aba !== 'pago' && Number(x.saldo) < Number(x.valor) && <p className="text-xs text-stone-500">de {brl(x.valor)}</p>}
              </div>
            </li>
          ))}
        </ul>

        {lista && visiveis.length > 0 && (
          <div className="grid grid-cols-2 gap-2 pb-20">
            <button className="btn-secundario" onClick={() => abrirPdf(gerarPdf())}><Icone nome="pdf" /> Ver PDF</button>
            <button className="btn-secundario" onClick={() => void compartilharPdf(gerarPdf(), 'contas-a-receber.pdf')}><Icone nome="exportar" /> Enviar PDF</button>
          </div>
        )}

        </>}

        {aba !== 'resumo' && selecionados.length > 0 && (
          <div className="fixed inset-x-0 bottom-16 z-40 mx-auto max-w-lg px-4 pb-[env(safe-area-inset-bottom)]">
            <button className="btn-primario w-full shadow-lg" onClick={() => setBaixaLote(true)}>
              <Icone nome="ok" /> Baixar {selecionados.length} título(s) · {brl(selecionados.reduce((s, x) => s + Number(x.saldo), 0))}
            </button>
          </div>
        )}
      </main>

      {aberto && <DetalheTitulo titulo={aberto} formas={formas} onFechar={() => setAberto(null)} onMudou={() => { setAberto(null); recarregar() }}
        onFiltrarCliente={(id) => { setClienteFiltro(id); setAberto(null) }} />}
      {baixaLote && <BaixaEmLote titulos={selecionados} formas={formas} onFechar={() => setBaixaLote(false)} onFeito={() => { setBaixaLote(false); recarregar() }} />}
      {novo && <NovoTitulo formas={formas} onFechar={() => setNovo(false)} onFeito={() => { setNovo(false); recarregar() }} />}
    </>
  )
}

type Formas = ReturnType<typeof useFormas>

function SelectForma({ formas, valor, onChange }: { formas: Formas; valor: string; onChange: (v: string) => void }) {
  return (
    <select className="campo" value={valor} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {formas.filter((f) => f.conta_como_venda !== false).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
    </select>
  )
}

function DetalheTitulo({ titulo: x, formas, onFechar, onMudou, onFiltrarCliente }: {
  titulo: Titulo; formas: Formas; onFechar: () => void; onMudou: () => void; onFiltrarCliente: (id: string) => void
}) {
  const [baixas, setBaixas] = useState<Recebimento[] | null>(null)
  const [valor, setValor] = useState(valorTxt(Number(x.saldo)))
  const [dataB, setDataB] = useState(hojeISO())
  const [forma, setForma] = useState(x.forma_pagamento_id ?? '')
  const [desconto, setDesconto] = useState('')
  const [juros, setJuros] = useState('')
  const [obs, setObs] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const nomeForma = (id: string | null) => formas.find((f) => f.id === id)?.nome ?? ''

  useEffect(() => {
    void supabase.from('recebimentos').select('*').eq('conta_id', x.id).order('data').order('criado_em')
      .then(({ data: d, error }) => { if (error) setErro(error.message); else setBaixas((d ?? []) as Recebimento[]) })
  }, [x.id])

  const v = valorNum(valor), d = valorNum(desconto), j = valorNum(juros)
  const restante = arred(Number(x.saldo) - v - d + j)

  async function baixar() {
    setErro(''); setSalvando(true)
    const { error } = await supabase.rpc('baixar_titulo', {
      p_conta: x.id, p_valor: v, p_data: dataB, p_forma: forma || null, p_desconto: d, p_juros: j, p_obs: obs || null,
    })
    setSalvando(false)
    if (error) setErro(error.message); else onMudou()
  }
  async function estornar(id: string) {
    if (!confirm('Estornar esta baixa? O valor volta a ficar em aberto.')) return
    const { error } = await supabase.rpc('estornar_recebimento', { p_id: id })
    if (error) setErro(error.message); else onMudou()
  }
  async function cancelar() {
    if (!confirm('Cancelar este título? Ele sai das contas a receber (não é apagado).')) return
    const { error } = await supabase.from('contas_receber').update({ ativo: false }).eq('id', x.id)
    if (error) setErro(error.message); else onMudou()
  }
  const temBaixa = (baixas ?? []).some((b) => !b.estornado)

  return (
    <Folha aberta onFechar={onFechar} titulo={`Título ${x.numero}`}>
      <div className="space-y-3 text-sm">
        <div className="rounded-xl bg-stone-50 p-3">
          <p className="font-semibold">{x.cliente_codigo} {nomeTit(x)}</p>
          {x.cliente_fantasia && x.cliente_fantasia !== x.cliente_nome && <p className="text-xs text-stone-500">{x.cliente_nome}</p>}
          <p className="mt-1 text-xs text-stone-600">
            Emissão {data(x.emissao)} · Vencimento <b>{data(x.vencimento)}</b>
            {x.parcelas > 1 && <> · parcela {x.parcela} de {x.parcelas}</>}
            {nomeForma(x.forma_pagamento_id) && <> · {nomeForma(x.forma_pagamento_id)}</>}
          </p>
          <p className="text-xs text-stone-600">
            {x.pedido_id ? <Link className="font-semibold text-marca-700 underline" to={`/pedidos/${x.pedido_id}`}>Pedido {x.pedido_numero}</Link>
              : x.origem === 'importado' ? 'Importado do sistema antigo' : 'Título avulso'}
            {x.observacao && <> · {x.observacao}</>}
          </p>
          <div className="mt-2 flex justify-between">
            <span>Valor {brl(x.valor)}</span>
            <span className="font-bold">Saldo {brl(x.saldo)}</span>
          </div>
          <button className="mt-1 text-xs font-semibold text-marca-700" onClick={() => onFiltrarCliente(x.cliente_id)}>Ver todos os títulos deste cliente</button>
        </div>

        {baixas && baixas.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase text-stone-500">Baixas</p>
            <ul className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
              {baixas.map((b) => (
                <li key={b.id} className={'flex items-center gap-2 px-3 py-2 ' + (b.estornado ? 'text-stone-400 line-through' : '')}>
                  <div className="min-w-0 flex-1">
                    <p>{data(b.data)} · {brl(b.valor)}{nomeForma(b.forma_pagamento_id) && ` · ${nomeForma(b.forma_pagamento_id)}`}</p>
                    {(Number(b.desconto) > 0 || Number(b.juros) > 0 || b.observacao) && (
                      <p className="text-xs text-stone-500">
                        {[Number(b.desconto) > 0 && `desconto ${brl(b.desconto)}`, Number(b.juros) > 0 && `juros ${brl(b.juros)}`, b.observacao].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  {!b.estornado && <button className="text-xs font-semibold text-red-700" onClick={() => void estornar(b.id)}>Estornar</button>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {Number(x.saldo) > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase text-stone-500">Dar baixa</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-stone-500">Valor recebido<input className="campo" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></label>
              <label className="text-xs text-stone-500">Data<input type="date" className="campo" value={dataB} onChange={(e) => setDataB(e.target.value)} /></label>
              <label className="text-xs text-stone-500">Desconto<input className="campo" inputMode="decimal" value={desconto} placeholder="0,00" onChange={(e) => setDesconto(e.target.value)} /></label>
              <label className="text-xs text-stone-500">Juros / multa<input className="campo" inputMode="decimal" value={juros} placeholder="0,00" onChange={(e) => setJuros(e.target.value)} /></label>
            </div>
            <label className="block text-xs text-stone-500">Forma de recebimento<SelectForma formas={formas} valor={forma} onChange={setForma} /></label>
            <input className="campo" placeholder="Observação (opcional)" value={obs} onChange={(e) => setObs(e.target.value)} />
            <p className="text-xs text-stone-500">{restante > 0.004 ? `Fica em aberto: ${brl(restante)} (baixa parcial)` : 'Quita o título.'}</p>
            {erro && <Aviso tipo="erro">{erro}</Aviso>}
            <button className="btn-primario w-full" disabled={salvando || v + d <= 0 || restante < -0.004} onClick={() => void baixar()}>
              <Icone nome="ok" /> {salvando ? 'Salvando...' : 'Confirmar baixa'}
            </button>
          </div>
        )}
        {Number(x.saldo) <= 0 && erro && <Aviso tipo="erro">{erro}</Aviso>}
        {!temBaixa && baixas && (
          <button className="btn-perigo w-full" onClick={() => void cancelar()}><Icone nome="lixo" /> Cancelar título</button>
        )}
      </div>
    </Folha>
  )
}

function BaixaEmLote({ titulos, formas, onFechar, onFeito }: { titulos: Titulo[]; formas: Formas; onFechar: () => void; onFeito: () => void }) {
  const [dataB, setDataB] = useState(hojeISO())
  const [forma, setForma] = useState('')
  const [erro, setErro] = useState('')
  const [feitos, setFeitos] = useState(0)
  const [salvando, setSalvando] = useState(false)
  const total = titulos.reduce((s, x) => s + Number(x.saldo), 0)

  async function baixar() {
    setErro(''); setSalvando(true)
    let n = 0
    for (const x of titulos) {
      const { error } = await supabase.rpc('baixar_titulo', {
        p_conta: x.id, p_valor: Number(x.saldo), p_data: dataB, p_forma: forma || x.forma_pagamento_id || null, p_desconto: 0, p_juros: 0, p_obs: null,
      })
      if (error) { setErro(`Título ${x.numero}: ${error.message}. Os anteriores já foram baixados.`); break }
      n++; setFeitos(n)
    }
    setSalvando(false)
    if (n === titulos.length) onFeito()
  }

  return (
    <Folha aberta onFechar={onFechar} titulo="Baixar títulos marcados">
      <div className="space-y-3 text-sm">
        <p>{titulos.length} título(s), valor total <b>{brl(total)}</b>. Cada um é quitado pelo saldo.</p>
        <label className="block text-xs text-stone-500">Data do recebimento<input type="date" className="campo" value={dataB} onChange={(e) => setDataB(e.target.value)} /></label>
        <label className="block text-xs text-stone-500">Forma (vazio = a do título)<SelectForma formas={formas} valor={forma} onChange={setForma} /></label>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <button className="btn-primario w-full" disabled={salvando} onClick={() => void baixar()}>
          <Icone nome="ok" /> {salvando ? `Baixando ${feitos}/${titulos.length}...` : 'Confirmar baixa'}
        </button>
      </div>
    </Folha>
  )
}

function NovoTitulo({ formas, onFechar, onFeito }: { formas: Formas; onFechar: () => void; onFeito: () => void }) {
  const clientes = useClientesMapa()
  const [busca, setBusca] = useState('')
  const [clienteId, setClienteId] = useState('')
  const [valor, setValor] = useState('')
  const [emissao, setEmissao] = useState(hojeISO())
  const [venc, setVenc] = useState(hojeISO())
  const [forma, setForma] = useState('')
  const [numero, setNumero] = useState('')
  const [obs, setObs] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const b = normalizar(busca)
  const opcoes = b ? [...clientes.values()].filter((c) => c.ativo && ehCliente(c) &&
    normalizar(`${c.codigo} ${c.razao_social} ${c.nome_fantasia ?? ''}`).includes(b)).slice(0, 8) : []
  const escolhido = clientes.get(clienteId)

  async function salvar() {
    setErro('')
    const v = valorNum(valor)
    if (!clienteId) return setErro('Escolha o cliente.')
    if (v <= 0) return setErro('Informe o valor.')
    setSalvando(true)
    const { error } = await supabase.from('contas_receber').insert({
      numero: numero.trim() || `AV-${Date.now().toString().slice(-6)}`, cliente_id: clienteId, emissao, vencimento: venc,
      valor: v, forma_pagamento_id: forma || null, origem: 'manual', observacao: obs.trim() || null,
    })
    setSalvando(false)
    if (error) setErro(error.message); else onFeito()
  }

  return (
    <Folha aberta onFechar={onFechar} titulo="Novo título avulso">
      <div className="space-y-3 text-sm">
        {escolhido ? (
          <div className="flex items-center justify-between rounded-xl bg-stone-50 p-3">
            <span className="font-semibold">{escolhido.codigo} {nomeCliente(escolhido)}</span>
            <button className="text-xs font-semibold text-marca-700" onClick={() => setClienteId('')}>Trocar</button>
          </div>
        ) : (
          <div>
            <Busca valor={busca} onChange={setBusca} placeholder="Buscar cliente" autoFocus />
            <ul className="mt-1 divide-y divide-stone-100">
              {opcoes.map((c) => (
                <li key={c.id}><button className="w-full py-2 text-left" onClick={() => { setClienteId(c.id); setForma(c.forma_pagamento_id ?? '') }}>{c.codigo} {nomeCliente(c)}</button></li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-stone-500">Valor<input className="campo" inputMode="decimal" value={valor} placeholder="0,00" onChange={(e) => setValor(e.target.value)} /></label>
          <label className="text-xs text-stone-500">Nº do título<input className="campo" value={numero} placeholder="automático" onChange={(e) => setNumero(e.target.value)} /></label>
          <label className="text-xs text-stone-500">Emissão<input type="date" className="campo" value={emissao} onChange={(e) => setEmissao(e.target.value)} /></label>
          <label className="text-xs text-stone-500">Vencimento<input type="date" className="campo" value={venc} onChange={(e) => setVenc(e.target.value)} /></label>
        </div>
        <label className="block text-xs text-stone-500">Forma<SelectForma formas={formas} valor={forma} onChange={setForma} /></label>
        <input className="campo" placeholder="Observação (opcional)" value={obs} onChange={(e) => setObs(e.target.value)} />
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <button className="btn-primario w-full" disabled={salvando} onClick={() => void salvar()}><Icone nome="ok" /> {salvando ? 'Salvando...' : 'Salvar título'}</button>
      </div>
    </Folha>
  )
}
