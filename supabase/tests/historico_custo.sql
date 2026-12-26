-- Teste do histórico de custo. Rode depois de fluxo_estoque.sql, no mesmo banco.
\set ON_ERROR_STOP 1
reset role;
insert into public.produtos (id, codigo, nome, preco_venda, preco_custo) values ('11111111-0000-0000-0000-0000000000c1', 'CUSTO1', 'Teste de custo', 10, null);
select 'sem custo (esperado 0)' t, count(*) from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1';
update public.produtos set preco_custo = 6 where codigo='CUSTO1';
update public.produtos set preco_custo = 6.5 where codigo='CUSTO1';
select 'correção no mesmo dia (esperado 1 linha, 6.5, desde 2000)' t, count(*), max(custo), min(desde)::date from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1';
update public.produto_custos set criado_em = now() - interval '5 days' where produto_id='11111111-0000-0000-0000-0000000000c1';
update public.produtos set preco_custo = 7 where codigo='CUSTO1';
update public.produtos set nome = 'Teste de custo 2' where codigo='CUSTO1';
select 'aumento (esperado 6.5 e 7)' t, custo, desde::date from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1' order by desde;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select 'gestor lê (esperado 2)' t, count(*) from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1';
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select 'vendedor não lê (esperado 0)' t, count(*) from public.produto_custos;
reset role;
