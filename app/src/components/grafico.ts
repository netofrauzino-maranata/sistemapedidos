// Contas comuns dos gráficos em SVG.
export function escala(min: number, max: number, partes: number) {
  const bruto = (max - min || 1) / partes
  const base = 10 ** Math.floor(Math.log10(bruto))
  const passo = [1, 2, 5, 10].map((m) => m * base).find((p) => p >= bruto)!
  const ini = Math.floor(min / passo + 1e-9) * passo, fim = Math.ceil(max / passo - 1e-9) * passo
  const marcas: number[] = []
  for (let v = ini; v <= fim + passo / 2; v += passo) marcas.push(Number(v.toFixed(6)))
  return { ini, fim: fim === ini ? ini + passo : fim, marcas }
}
export const curto = (v: number) => (Math.abs(v) >= 1000 ? `${String(Number((v / 1000).toFixed(1))).replace('.', ',')} mil` : String(v))
export const pct = (v: number | null) => (v === null ? '-' : `${v.toFixed(1).replace('.', ',')}%`)
