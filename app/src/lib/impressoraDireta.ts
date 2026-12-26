// Impressão direta, sem outro app: Web Serial sobre Bluetooth clássico (perfil serial, SPP).
// Precisa do Chrome 138 ou mais novo no Android e da impressora já pareada no Bluetooth do celular.
// A escolha da impressora é do Chrome, que lembra dela; aqui fica sempre no máximo uma autorizada.
interface Porta {
  open(o: { baudRate: number; bufferSize?: number }): Promise<void>
  close(): Promise<void>
  forget?(): Promise<void>
  readonly writable: WritableStream<Uint8Array> | null
}
interface Serial { requestPort(): Promise<Porta>; getPorts(): Promise<Porta[]> }

const serial = () => (navigator as unknown as { serial?: Serial }).serial
const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const LIMITE_CONEXAO = 20_000
const LIMITE_ENVIO = 60_000
const SEM_SUPORTE = 'Este navegador não imprime direto. No Android, atualize o Google Chrome pela Play Store e abra o app por ele, ou use o modo App RawBT.'
const SEM_CONEXAO = 'Não consegui conectar na impressora. Confira se ela está ligada, perto do celular e sem outro celular conectado nela, e tente de novo.'

export const temImpressaoDireta = () => !!serial()

export async function impressoraEscolhida() {
  try { return !!(await serial()?.getPorts())?.length } catch { return false }
}

// Abre a lista do Chrome. Só funciona logo depois de um toque na tela.
export async function escolherImpressora(): Promise<Porta> {
  const s = serial()
  if (!s) throw new Error(SEM_SUPORTE)
  let nova: Porta
  try { nova = await s.requestPort() } catch (e) {
    const nome = (e as Error).name
    if (nome === 'NotFoundError') throw new Error('Nenhuma impressora escolhida. Se ela não apareceu na lista, faça antes o pareamento no Bluetooth do celular.')
    if (nome === 'SecurityError') throw new Error('Escolha a impressora em Mais > Impressora Bluetooth e tente de novo.')
    throw e
  }
  // esquece as anteriores, para não imprimir na impressora errada
  for (const p of await s.getPorts()) if (p !== nova) await p.forget?.().catch(() => {})
  return nova
}

function comLimite<T>(p: Promise<T>, ms: number, texto: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>
  const limite = new Promise<never>((_, falha) => { t = setTimeout(() => falha(new Error(texto)), ms) })
  return Promise.race([p, limite]).finally(() => clearTimeout(t))
}

async function abrir(porta: Porta) {
  if (porta.writable) await porta.close().catch(() => {}) // sobrou aberta de uma impressão que falhou
  // a velocidade é obrigatória na API, mas o Bluetooth ignora
  const conectar = () => porta.open({ baudRate: 9600, bufferSize: 4096 })
  let desistiu = false
  const abrindo = conectar().catch(async (e) => {
    if (desistiu) throw e
    await esperar(1000) // impressora que acabou de acordar costuma recusar a primeira vez
    return conectar()
  })
  try { await comLimite(abrindo, LIMITE_CONEXAO, SEM_CONEXAO) } catch {
    desistiu = true
    void abrindo.then(() => porta.close()).catch(() => {}) // conectou tarde demais: solta a impressora
    throw new Error(SEM_CONEXAO)
  }
}

let ocupada = false

export async function imprimirDireto(bytes: Uint8Array) {
  const s = serial()
  if (!s) throw new Error(SEM_SUPORTE)
  if (ocupada) throw new Error('Ainda estou imprimindo o anterior. Aguarde terminar.')
  ocupada = true
  try {
    const porta = (await s.getPorts())[0] ?? (await escolherImpressora())
    await abrir(porta)
    const w = porta.writable!.getWriter()
    try {
      await comLimite((async () => {
        for (let i = 0; i < bytes.length; i += 1024) await w.write(bytes.slice(i, i + 1024))
      })(), LIMITE_ENVIO, 'limite')
      // fechar logo depois de enviar pode cortar o fim do cupom: espera a impressora receber tudo
      await esperar(Math.min(5000, 800 + bytes.length / 8))
    } catch {
      void w.abort().catch(() => {})
      throw new Error('A conexão com a impressora caiu no meio. Confira o papel e a bateria e imprima de novo.')
    } finally {
      w.releaseLock()
      // solta a impressora, para outro celular poder usar
      await comLimite(porta.close(), 5000, 'limite').catch(() => {})
    }
  } finally { ocupada = false }
}
