// Contorna um defeito do iPhone (iOS 26, WebKit 297779 e 300523): depois que o teclado
// fecha, o que é fixo na tela (menu de baixo, botão Novo pedido, cabeçalho) continua
// deslocado pela altura do teclado. Rolar 1px e voltar faz o Safari recalcular a posição.

const ehIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) // iPad se apresenta como Mac

const digitando = () => {
  const e = document.activeElement
  return !!e && e.matches('input, textarea, select, [contenteditable="true"]')
}

function reposicionar() {
  if (digitando() || (window.visualViewport?.scale ?? 1) !== 1) return
  const x = window.scrollX, y = window.scrollY
  const outro = y > 0 ? y - 1 : y + 1
  window.scrollTo(x, outro)
  requestAnimationFrame(() => {
    // se a pessoa rolou ou trocou de tela nesse meio tempo, não puxa de volta
    if (Math.abs(window.scrollY - outro) < 1) window.scrollTo(x, y)
  })
}

export function iniciarCorrecaoTeclado() {
  if (!ehIOS()) return
  let esperas: number[] = []
  const agendar = () => {
    esperas.forEach(clearTimeout)
    // o teclado leva uns 300ms para descer: tenta durante e depois
    esperas = [100, 400, 800].map((ms) => window.setTimeout(reposicionar, ms))
  }
  document.addEventListener('focusout', agendar)
  // campo que some da tela com o teclado aberto (escolher produto, salvar pedido) não avisa
  // com focusout; aí quem avisa é a área visível voltando a crescer
  const vv = window.visualViewport
  let altura = vv?.height ?? 0
  vv?.addEventListener('resize', () => {
    if (vv.height > altura + 100) agendar()
    altura = vv.height
  })
}
