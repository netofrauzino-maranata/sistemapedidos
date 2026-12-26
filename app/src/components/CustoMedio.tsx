import { useCallback, useEffect, useState } from 'react'
import { brl, dataHora, num } from '../lib/formato'
import { supabase } from '../lib/supabase'
import { Aviso, Campo, CampoPreco, Folha } from './ui'

// Custo médio do produto (só gestor): valor de hoje, histórico com a data de cada alteração e correção.
// Quem calcula é o banco (migração custo_medio). Precisa de internet.

interface Linha { id: string; origem: string; custo: number; custo_informado: number | null; quantidade: number | null; saldo_antes: number | null; criado_em: string }
const ORIGEM: Record<string, string> = { inicial: 'Ponto de partida', entrada: 'Entrada de mercadoria', ajuste: 'Ajuste de estoque', cadastro: 'Custo mudado no cadastro', correcao: 'Correção do custo médio' }
// custo com até 4 casas, sem perder a diferença pequena
const custo = (v: number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })

export function CustoMedio({ produto, venda }: { produto: string; venda: number }) {
  const [linhas, setLinhas] = useState<Linha[] | null>(null)
  const [aberta, setAberta] = useState(false)
  const [novo, setNovo] = useState<number | null>(null)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const ler = useCallback(async () => {
    const { data } = await supabase.from('produto_custos').select('id, origem, custo, custo_informado, quantidade, saldo_antes, criado_em')
      .eq('produto_id', produto).order('desde', { ascending: false }).limit(200)
    setLinhas((data ?? null) as Linha[] | null)
  }, [produto])
  useEffect(() => { void ler() }, [ler])

  if (!linhas?.length) return null
  const medio = Number(linhas[0].custo)

  async function corrigir() {
    if (!novo) return setErro('Digite o custo médio certo.')
    setErro(''); setSalvando(true)
    const { error } = await supabase.rpc('corrigir_custo_medio', { p_produto: produto, p_custo: novo })
    setSalvando(false)
    if (error) return setErro(error.message)
    await ler(); setAberta(false)
  }

  return (
    <div className="col-span-2 flex items-center justify-between gap-3 rounded-xl bg-marca-50 px-3 py-2 text-sm">
      <p>Custo médio <b>{custo(medio)}</b>{venda > 0 && <> · margem <b>{(((venda - medio) / venda) * 100).toFixed(1).replace('.', ',')}%</b></>}</p>
      <button type="button" className="shrink-0 font-bold text-marca-700 underline" onClick={() => { setNovo(medio); setErro(''); setAberta(true) }}>Histórico</button>
      <Folha aberta={aberta} onFechar={() => setAberta(false)} titulo="Histórico do custo">
        <ul className="divide-y divide-stone-100">
          {linhas.map((l) => (
            <li key={l.id} className="flex items-center gap-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{ORIGEM[l.origem] ?? l.origem}</p>
                <p className="text-xs text-stone-500">{dataHora(l.criado_em)}
                  {l.quantidade !== null && ` · entrou ${num(l.quantidade)} a ${custo(l.custo_informado ?? 0)}, havia ${num(l.saldo_antes)}`}
                  {l.origem === 'cadastro' && ` · novo custo ${custo(l.custo_informado ?? 0)}`}</p>
              </div>
              <div className="text-right"><p className="text-xs text-stone-500">médio</p><b>{custo(l.custo)}</b></div>
            </li>
          ))}
        </ul>
        {/* está dentro do formulário do produto: Enter aqui não pode salvar o produto */}
        <div className="mt-3 space-y-2 border-t border-stone-200 pt-3" onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }}>
          <Campo rotulo="Corrigir o custo médio (R$)" dica="Só se ele estiver errado. Vale desde a última alteração da lista."><CampoPreco casas={4} valor={novo} onChange={setNovo} /></Campo>
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <button type="button" className="btn-secundario w-full" disabled={salvando || !novo || novo === medio} onClick={() => void corrigir()}>{salvando ? 'Salvando...' : `Corrigir para ${brl(novo)}`}</button>
        </div>
      </Folha>
    </div>
  )
}
