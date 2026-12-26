import type { Session } from '@supabase/supabase-js'
import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { db, limparBancoLocal } from './db'
import { CHAVE_SESSAO, supabase } from './supabase'
import { entregasPendentes, limparRotaLocal } from './rota'
import { iniciarSincronizacaoAutomatica } from './sync'
import type { Perfil } from './tipos'

interface Ctx {
  session: Session | null
  perfil: Perfil | null
  carregando: boolean
  gestor: boolean
  sair: () => Promise<void>
}
const AuthCtx = createContext<Ctx>({ session: null, perfil: null, carregando: true, gestor: false, sair: async () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    // Sem internet o Supabase não consegue renovar o login e devolveria "sem sessão".
    // Nesse caso usamos a sessão guardada no celular: o vendedor continua trabalhando
    // offline e a renovação acontece sozinha quando a rede voltar.
    // Entra na hora: o Supabase fica uns 30 segundos tentando renovar antes de desistir.
    const guardada = navigator.onLine ? null : sessaoGuardada()
    if (guardada) { setSession(guardada); setCarregando(false) }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session ?? (navigator.onLine ? null : sessaoGuardada()))
      setCarregando(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      if (!s && !navigator.onLine && sessaoGuardada()) return
      setSession(s)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  useEffect(() => {
    if (!uid) return
    // perfil direto do servidor na entrada (o resto vem pela sincronização).
    // Motorista não sincroniza nada: a tela dele lê só a rota (lib/rota.ts).
    let cancelado = false
    let parar: (() => void) | undefined
    void (async () => {
      let p: Perfil | undefined
      try {
        const { data } = await supabase.from('perfis').select('*').eq('id', uid).maybeSingle()
        if (data) { p = data as Perfil; await db.perfis.put(p) }
      } catch { /* sem internet */ }
      p ??= await db.perfis.get(uid)
      if (cancelado || p?.papel === 'motorista') return
      parar = iniciarSincronizacaoAutomatica()
    })()
    return () => { cancelado = true; parar?.() }
  }, [uid])

  const perfil = useLiveQuery(() => (uid ? db.perfis.get(uid) : undefined), [uid]) ?? null

  const sair = async () => {
    if (perfil?.papel === 'motorista') {
      const n = entregasPendentes()
      if (n && !confirm(`Há ${n} entrega(s) marcada(s) sem internet que ainda não foram enviadas. Sair mesmo assim?`)) return
      limparRotaLocal()
    }
    const pendentes = await db.pedidos.where('_sync').notEqual('ok').count()
    if (pendentes && !confirm(`Há ${pendentes} pedido(s) não enviados. Se sair agora eles serão perdidos. Sair mesmo assim?`)) return
    const fotos = await db.layouts.where('_sync').anyOf('pendente', 'erro').count()
    if (fotos && !confirm(`Há ${fotos} foto(s) de layout não enviadas. Se sair agora elas serão perdidas. Sair mesmo assim?`)) return
    await supabase.auth.signOut({ scope: 'local' }) // funciona até sem internet
    setSession(null)
    await limparBancoLocal()
  }

  return (
    <AuthCtx.Provider value={{ session, perfil, carregando, gestor: perfil?.papel === 'gestor' && perfil.ativo, sair }}>
      {children}
    </AuthCtx.Provider>
  )
}

export const useAuth = () => useContext(AuthCtx)

function sessaoGuardada(): Session | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      if (k === CHAVE_SESSAO) {
        const s = JSON.parse(localStorage.getItem(k) ?? 'null')
        if (s?.user?.id) return s as Session
      }
    }
  } catch { /* sem armazenamento */ }
  return null
}
