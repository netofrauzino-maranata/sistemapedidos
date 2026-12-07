-- Teste do perfil motorista e da rota. Rode depois de fluxo_estoque.sql.
\set ON_ERROR_STOP 1
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000d','motorista@maranata.com','{"nome":"Motorista"}');

-- ===== GESTOR libera como motorista e monta a rota
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
update public.perfis set papel = 'motorista', ativo = true where id = '00000000-0000-0000-0000-00000000000d';
insert into public.clientes (id, razao_social, vendedor_id) values
 ('22222222-0000-0000-0000-000000000009','Cliente sem vendedor',null);
select public.salvar_rota(current_date, '00000000-0000-0000-0000-00000000000d',
  '[{"cliente_id":"22222222-0000-0000-0000-000000000001","pedido_ids":["44444444-0000-0000-0000-000000000001"]}]') is not null as rota_criada;
do $$ begin
  perform public.salvar_rota(current_date, '00000000-0000-0000-0000-00000000000b', '[]');
  raise exception 'FALHOU: rota para quem não é motorista';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: só manda rota para motorista';
end $$;

-- ===== MOTORISTA
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
select 'produtos que o motorista vê (esperado 0)' t, count(*) from public.produtos;
select 'clientes que o motorista vê direto (esperado 0)' t, count(*) from public.clientes;
select 'pedidos que o motorista vê (esperado 0)' t, count(*) from public.pedidos;
select 'movimentos que o motorista vê (esperado 0)' t, count(*) from public.movimentos_estoque;
select 'rotas direto (esperado 0)' t, count(*) from public.rotas;
select 'paradas na rota dele (esperado 1)' t, jsonb_array_length(public.minhas_rotas()->0->'paradas');
select 'tem preço no retorno? (esperado false)' t, public.minhas_rotas()::text ~ 'preco|total' as tem;
select 'itens da parada (esperado 1 item, 12)' t, public.minhas_rotas()->0->'paradas'->0->'itens';
select 'marcar entrega (esperado true)' t,
  public.marcar_entrega((public.minhas_rotas()->0->'paradas'->0->>'id')::uuid, true);
select 'localização cliente da rota (esperado true)' t,
  public.salvar_localizacao_cliente('22222222-0000-0000-0000-000000000001', -10.1, -48.3, 5);
select 'localização cliente fora da rota (esperado false)' t,
  public.salvar_localizacao_cliente('22222222-0000-0000-0000-000000000009', -10.1, -48.3, 5);
do $$ begin
  perform public.salvar_pedido('{"id":"44444444-0000-0000-0000-0000000000d1","cliente_id":"22222222-0000-0000-0000-000000000009","itens":[]}');
  raise exception 'FALHOU: motorista fez pedido';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: motorista não faz pedido';
end $$;
do $$ begin
  perform public.salvar_rota(current_date, '00000000-0000-0000-0000-00000000000d', '[]');
  raise exception 'FALHOU: motorista montou rota';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: motorista não monta rota';
end $$;

-- ===== GESTOR reenvia a rota: a entrega marcada continua
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select public.salvar_rota(current_date, '00000000-0000-0000-0000-00000000000d',
  '[{"cliente_id":"22222222-0000-0000-0000-000000000009","pedido_ids":[]},
    {"cliente_id":"22222222-0000-0000-0000-000000000001","pedido_ids":["44444444-0000-0000-0000-000000000001"]}]') is not null;
select 'paradas após reenvio (esperado 9 ordem 1 sem entrega, 1 ordem 2 entregue)' t, right(cliente_id::text, 1) cli, ordem, entregue_em is not null entregue
  from public.rota_paradas where ativo order by ordem;
-- vendedor não vê rota
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select 'rotas que o vendedor vê (esperado 0)' t, count(*) from public.rotas;
select 'minhas_rotas do vendedor (esperado [])' t, public.minhas_rotas();
reset role;
