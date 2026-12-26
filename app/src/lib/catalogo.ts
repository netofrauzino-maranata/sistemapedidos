import type { Categoria, Produto } from './tipos'

// Regras do catálogo (online e PDF), iguais às do banco (catalogo_geral / catalogo_publico):
// aparece se o produto está ativo, com "Aparece no catálogo" e a categoria não está escondida.
// Ordem: categorias.ordem, depois produtos.ordem_catalogo (vazio vai para o fim, por nome).

export const DESTAQUES = 'Destaques'

export const categoriaNoCatalogo = (c?: Categoria | null) => !c || (c.ativo && c.mostrar_catalogo !== false)

export function ordemItemCatalogo(a: Pick<Produto, 'nome' | 'ordem_catalogo'>, b: Pick<Produto, 'nome' | 'ordem_catalogo'>) {
  return (a.ordem_catalogo ?? 1e9) - (b.ordem_catalogo ?? 1e9) || a.nome.localeCompare(b.nome)
}

export function ordemCategoria(a: Pick<Categoria, 'nome' | 'ordem'>, b: Pick<Categoria, 'nome' | 'ordem'>) {
  return (a.ordem ?? 0) - (b.ordem ?? 0) || a.nome.localeCompare(b.nome)
}

export function produtosDoCatalogo(produtos: Produto[], categorias: Categoria[]) {
  const cat = new Map(categorias.map((c) => [c.id, c]))
  return produtos.filter((p) => p.ativo && p.mostrar_catalogo && categoriaNoCatalogo(p.categoria_id ? cat.get(p.categoria_id) : null))
}
