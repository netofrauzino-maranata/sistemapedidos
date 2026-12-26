-- Teste do custo médio. Rode depois de fluxo_estoque.sql, no mesmo banco. Qualquer diferença para com erro.
\set ON_ERROR_STOP 1
reset role;
create or replace function public._confere(p_nome text, p_medio numeric, p_linhas int) returns void language plpgsql as $$
declare m numeric; n int;
begin
  select custo into m from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1' order by desde desc limit 1;
  select count(*) into n from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1';
  if m is distinct from p_medio or n <> p_linhas then raise exception 'FALHOU %: médio % (esperado %), linhas % (esperado %)', p_nome, m, p_medio, n, p_linhas; end if;
  raise notice 'ok: %', p_nome;
end $$;
create or replace function public._entrada(p_tipo text, p_q numeric, p_c numeric) returns void language sql as $$
  select public.registrar_entrada(jsonb_build_object('tipo', p_tipo, 'itens', jsonb_build_array(
    jsonb_build_object('produto_id','11111111-0000-0000-0000-0000000000c1','quantidade',p_q,'custo_unitario',p_c)))) $$;
grant execute on function public._entrada(text,numeric,numeric) to authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);

insert into public.produtos (id, codigo, nome, preco_venda) values ('11111111-0000-0000-0000-0000000000c1','CUSTO1','Teste de custo',20);
select public._confere('produto sem custo não tem histórico', null, 0);
update public.produtos set preco_custo=10.35 where codigo='CUSTO1';
select public._confere('primeiro custo', 10.35, 1);
select public._entrada('compra', 100, 10.35);
select public._confere('entrada com o mesmo custo (1 linha, não 2)', 10.35, 2);
select public._entrada('compra', 100, 11);
select public._confere('100 a 10,35 + 100 a 11', 10.675, 3);
update public.produtos set preco_custo=10.50 where codigo='CUSTO1';
select public._confere('mudar cadastro com saldo guarda a data e mantém o médio', 10.675, 4);
update public.produtos set nome='Teste 2', preco_custo=10.50 where codigo='CUSTO1';
select public._confere('salvar cadastro sem mudar custo não gera linha', 10.675, 4);
select public.ajustar_estoque('11111111-0000-0000-0000-0000000000c1', null, 200, 'contagem');
select public._confere('ajuste para mais entra pelo último custo', 10.5875, 5);
select public.ajustar_estoque('11111111-0000-0000-0000-0000000000c1', null, -450, 'perda');
select public._confere('ajuste para menos não mexe', 10.5875, 5);
select public._entrada('compra', 100, 12);
select public._confere('estoque negativo: vale o custo do que entrou', 12, 6);
select public._entrada('devolucao', 10, 5);
select public._confere('devolução de cliente não mexe', 12, 6);
update public.produtos set preco_custo=12 where codigo='CUSTO1';
select public._confere('volta do cadastro', 12, 7);
select public._entrada('bonificacao', 60, null);
select public._confere('bonificação sem custo baixa o médio (saldo 60 + 60 grátis)', 6, 8);
select public.corrigir_custo_medio('11111111-0000-0000-0000-0000000000c1', 9);
select public._confere('correção', 9, 9);
do $$ begin
  if (select preco_custo from public.produtos where codigo='CUSTO1') <> 12 then raise exception 'FALHOU: último custo do cadastro mudou'; end if;
  if (select count(*) from public.produto_custos where produto_id='11111111-0000-0000-0000-0000000000c1' and desde < '2001-01-01') <> 1 then raise exception 'FALHOU: só o primeiro custo vale para o passado'; end if;
end $$;
set role authenticated;
do $$ begin
  if (select count(*) from public.produto_custos) = 0 then raise exception 'FALHOU: gestor não lê'; end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',true);
  if (select count(*) from public.produto_custos) <> 0 then raise exception 'FALHOU: vendedor lê custo'; end if;
  begin
    perform public.corrigir_custo_medio('11111111-0000-0000-0000-0000000000c1', 1);
    raise exception 'FALHOU: vendedor corrigiu custo';
  exception when insufficient_privilege then raise notice 'ok: vendedor não lê nem corrige'; end;
end $$;
reset role;
drop function public._confere(text,numeric,int); drop function public._entrada(text,numeric,numeric);
