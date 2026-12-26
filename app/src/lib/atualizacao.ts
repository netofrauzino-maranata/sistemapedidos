// Versão nova do app. No Android o app instalado fica dias aberto em segundo plano e, sem abrir de novo,
// o navegador não procura versão nova. Aqui o app procura ao abrir, ao voltar para a tela, ao voltar a
// internet e a cada 30 minutos. O service worker novo assume sozinho; a página só muda depois de recarregar.
import { useEffect, useState } from 'react'

const INTERVALO = 30 * 60 * 1000
const MINIMO = 60 * 1000 // não procura mais de uma vez por minuto ao voltar para a tela

let nova = false
let registro: ServiceWorkerRegistration | null = null
let ultima = 0
const ouvintes = new Set<() => void>()

export async function procurarAtualizacao(): Promise<void> {
  if (!registro || !navigator.onLine) return
  ultima = Date.now()
  await registro.update()
}

export function iniciarAtualizacao() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  // na primeira instalação também há troca de controlador, mas a página já é a nova
  let tinhaControle = !!sw.controller
  sw.addEventListener('controllerchange', () => {
    if (!tinhaControle) { tinhaControle = true; return }
    nova = true
    ouvintes.forEach((f) => f())
  })
  const tentar = () => {
    if (document.visibilityState === 'visible' && Date.now() - ultima > MINIMO) procurarAtualizacao().catch(() => {})
  }
  window.addEventListener('load', () => {
    sw.register('/sw.js', { scope: '/' }).then((r) => { registro = r; ultima = Date.now() }).catch(() => {})
  })
  document.addEventListener('visibilitychange', tentar)
  window.addEventListener('online', tentar)
  setInterval(tentar, INTERVALO)
}

export function useVersaoNova() {
  const [v, setV] = useState(nova)
  useEffect(() => {
    const f = () => setV(nova)
    ouvintes.add(f)
    f()
    return () => { ouvintes.delete(f) }
  }, [])
  return v
}
