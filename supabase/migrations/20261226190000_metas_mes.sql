-- Meta de venda e despesas fixas de cada mês, digitadas pelo gestor no Relatório de vendas.
-- Tabela nova; não mexe em nada que já existe. Só o gestor lê e grava.
create table public.metas_mes (
  mes            date primary key check (extract(day from mes) = 1), -- primeiro dia do mês
  meta           numeric(14,2) check (meta > 0),
  despesas       numeric(14,2) check (despesas > 0),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);
create trigger tg_metas_mes_atualizado before update on public.metas_mes
  for each row execute function public.tg_atualizado_em();
alter table public.metas_mes enable row level security;
create policy metas_mes_gestor on public.metas_mes for all to authenticated
  using (public.eh_gestor()) with check (public.eh_gestor());
revoke all on public.metas_mes from anon, authenticated;
grant select, insert, update on public.metas_mes to authenticated;
