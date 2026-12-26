import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Aviso, Campo, Folha, Icone } from './ui'

// Troca da própria senha (precisa de internet). Serve para quem entrou com a senha inicial.
export function TrocarSenha() {
  const [aberta, setAberta] = useState(false)
  const [senha, setSenha] = useState('')
  const [conf, setConf] = useState('')
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (senha.length < 6) return setMsg({ tipo: 'erro', texto: 'A senha precisa de pelo menos 6 caracteres.' })
    if (senha !== conf) return setMsg({ tipo: 'erro', texto: 'As duas senhas não são iguais.' })
    if (!navigator.onLine) return setMsg({ tipo: 'erro', texto: 'Sem internet. Tente de novo quando tiver sinal.' })
    setOcupado(true)
    const { error } = await supabase.auth.updateUser({ password: senha })
    setOcupado(false)
    if (error) return setMsg({ tipo: 'erro', texto: /different from the old/i.test(error.message) ? 'A senha nova precisa ser diferente da atual.' : error.message })
    setSenha(''); setConf('')
    setMsg({ tipo: 'ok', texto: 'Senha trocada. Use a nova senha da próxima vez que entrar.' })
  }

  return <>
    <button className="btn-secundario w-full" onClick={() => { setMsg(null); setAberta(true) }}><Icone nome="editar" /> Trocar minha senha</button>
    <Folha aberta={aberta} onFechar={() => setAberta(false)} titulo="Trocar minha senha">
      <form className="space-y-3" onSubmit={(e) => void salvar(e)}>
        <Campo rotulo="Senha nova"><input className="campo" type="password" autoComplete="new-password" minLength={6} required value={senha} onChange={(e) => setSenha(e.target.value)} /></Campo>
        <Campo rotulo="Repita a senha nova"><input className="campo" type="password" autoComplete="new-password" minLength={6} required value={conf} onChange={(e) => setConf(e.target.value)} /></Campo>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <button className="btn-primario w-full" disabled={ocupado}>{ocupado ? 'Salvando...' : 'Salvar senha nova'}</button>
      </form>
    </Folha>
  </>
}
