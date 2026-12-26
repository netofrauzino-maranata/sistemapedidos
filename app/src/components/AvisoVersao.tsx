import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useVersaoNova } from '../lib/atualizacao'
import { Icone } from './ui'

// Aviso de versão nova. Nunca recarrega sozinho no meio de um cadastro ou pedido:
// só na tela Início (sem nada para digitar). Nas outras, a pessoa toca em Atualizar.
export function AvisoVersao({ automatico = false }: { automatico?: boolean }) {
  const nova = useVersaoNova()
  const { pathname } = useLocation()
  const recarregar = nova && automatico && pathname === '/'
  useEffect(() => { if (recarregar) window.location.reload() }, [recarregar])
  if (!nova || recarregar) return null
  return (
    <div role="status" className="flex items-center justify-between gap-3 bg-destaque px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-sm font-semibold text-stone-900">
      <span>Tem versão nova do app. Salve o que estiver digitando.</span>
      <button className="flex shrink-0 items-center gap-1 rounded-full bg-marca-700 px-3 py-1.5 text-white" onClick={() => window.location.reload()}>
        <Icone nome="sync" className="h-4 w-4" /> Atualizar
      </button>
    </div>
  )
}
