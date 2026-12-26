import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

// Onde o login fica guardado no celular (auth.tsx lê daqui quando está sem internet).
export const CHAVE_SESSAO = 'maranata-auth'

export const supabaseConfigurado = Boolean(url && key)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'sem-chave', {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: CHAVE_SESSAO },
})
