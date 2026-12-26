-- Editar catálogo pelo app (Mais > Editar catálogo):
--  * produtos.ordem_catalogo: ordem do item dentro da categoria (vazio = depois, por nome)
--  * produtos.destaque: aparece também na faixa "Destaques" no topo do catálogo online e do PDF
--  * categorias.mostrar_catalogo: esconde a categoria inteira do catálogo (os produtos continuam no app)
-- Ordem das categorias continua em categorias.ordem.

alter table public.produtos   add column if not exists ordem_catalogo int;
alter table public.produtos   add column if not exists destaque boolean not null default false;
alter table public.categorias add column if not exists mostrar_catalogo boolean not null default true;

-- Grava a ordem de uma lista (posição na lista = ordem). Só gestor.
create or replace function public.ordenar_produtos_catalogo(p_ids uuid[])
returns setof public.produtos language plpgsql set search_path = public as $$
begin
  if not public.eh_gestor() then raise exception 'Só o gestor pode mudar o catálogo.'; end if;
  return query
    update public.produtos p set ordem_catalogo = x.pos
    from unnest(p_ids) with ordinality as x(id, pos)
    where p.id = x.id and p.ordem_catalogo is distinct from x.pos
    returning p.*;
end $$;

create or replace function public.ordenar_categorias(p_ids uuid[])
returns setof public.categorias language plpgsql set search_path = public as $$
begin
  if not public.eh_gestor() then raise exception 'Só o gestor pode mudar o catálogo.'; end if;
  return query
    update public.categorias c set ordem = x.pos
    from unnest(p_ids) with ordinality as x(id, pos)
    where c.id = x.id and c.ordem is distinct from x.pos
    returning c.*;
end $$;

revoke execute on function public.ordenar_produtos_catalogo(uuid[]) from public, anon;
revoke execute on function public.ordenar_categorias(uuid[]) from public, anon;
grant execute on function public.ordenar_produtos_catalogo(uuid[]) to authenticated;
grant execute on function public.ordenar_categorias(uuid[]) to authenticated;

create or replace function public.catalogo_publico(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cliente', coalesce(nullif(c.nome_fantasia, ''), c.razao_social),
    'empresa', (select jsonb_build_object('nome', coalesce(nullif(e.nome_fantasia, ''), e.razao_social),
                       'telefone', e.telefone, 'whatsapp', e.whatsapp) from public.empresa e where e.id = 1),
    'produtos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'unidade', p.unidade,
               'qtd_embalagem', p.qtd_embalagem, 'marca', p.marca, 'descricao', p.descricao, 'foto_url', p.foto_url,
               'categoria', cat.nome, 'destaque', p.destaque, 'preco', coalesce(ti.preco, p.preco_venda))
             order by cat.ordem nulls last, cat.nome nulls last, p.ordem_catalogo nulls last, p.nome), '[]'::jsonb)
      from public.produtos p
      left join public.categorias cat on cat.id = p.categoria_id and cat.ativo
      left join public.tabela_preco_itens ti on ti.produto_id = p.id and ti.tabela_id = c.tabela_preco_id and ti.ativo
        and exists (select 1 from public.tabelas_preco tp where tp.id = ti.tabela_id and tp.ativo)
      where p.ativo and p.mostrar_catalogo and coalesce(cat.mostrar_catalogo, true))
  )
  from public.clientes c
  where c.link_token = p_token and c.ativo and length(p_token) >= 20;
$$;

create or replace function public.catalogo_geral()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cliente', null,
    'empresa', (select jsonb_build_object('nome', coalesce(nullif(e.nome_fantasia, ''), e.razao_social),
                       'telefone', e.telefone, 'whatsapp', e.whatsapp) from public.empresa e where e.id = 1),
    'produtos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'unidade', p.unidade,
               'qtd_embalagem', p.qtd_embalagem, 'marca', p.marca, 'descricao', p.descricao, 'foto_url', p.foto_url,
               'categoria', cat.nome, 'destaque', p.destaque, 'preco', p.preco_venda)
             order by cat.ordem nulls last, cat.nome nulls last, p.ordem_catalogo nulls last, p.nome), '[]'::jsonb)
      from public.produtos p
      left join public.categorias cat on cat.id = p.categoria_id and cat.ativo
      where p.ativo and p.mostrar_catalogo and coalesce(cat.mostrar_catalogo, true))
  );
$$;
