-- Teste da meta do mês. Rode depois de fluxo_estoque.sql, no mesmo banco.
\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
insert into public.metas_mes (mes, meta) values ('2026-12-01', 200000) on conflict (mes) do update set meta = excluded.meta;
insert into public.metas_mes (mes, meta, despesas) values ('2026-12-01', 250000, 30000) on conflict (mes) do update set meta = excluded.meta, despesas = excluded.despesas;
do $$ begin
  if (select meta from public.metas_mes where mes='2026-12-01') <> 250000 then raise exception 'FALHOU: meta não atualizou'; end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',true);
  if (select count(*) from public.metas_mes) <> 0 then raise exception 'FALHOU: vendedor lê a meta'; end if;
  begin
    insert into public.metas_mes (mes, meta) values ('2027-01-01', 1);
    raise exception 'FALHOU: vendedor gravou meta';
  exception when insufficient_privilege then raise notice 'ok: só o gestor lê e grava a meta'; end;
end $$;
reset role;
