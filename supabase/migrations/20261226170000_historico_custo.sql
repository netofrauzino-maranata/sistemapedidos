-- Histórico do custo de cada produto, para o relatório de margem.
-- Sem isso, mudar o custo hoje mudaria também a margem dos meses passados.
-- Só o gestor lê; quem grava é o trigger. Não altera nenhum dado que já existe.

create table public.produto_custos (
  id          uuid primary key default gen_random_uuid(),
  produto_id  uuid not null references public.produtos(id),
  custo       numeric(12,4) not null check (custo > 0),
  desde       timestamptz not null default now(), -- vale para vendas a partir daqui
  usuario_id  uuid references public.perfis(id) default auth.uid(),
  criado_em   timestamptz not null default now()
);
create index produto_custos_produto_idx on public.produto_custos (produto_id, desde desc);

alter table public.produto_custos enable row level security;
create policy produto_custos_gestor on public.produto_custos for select to authenticated using (public.eh_gestor());
revoke all on public.produto_custos from anon, authenticated;
grant select on public.produto_custos to authenticated;

create or replace function public.tg_produto_custo()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ultimo public.produto_custos;
begin
  if coalesce(new.preco_custo, 0) <= 0 then return new; end if;
  select * into v_ultimo from public.produto_custos where produto_id = new.id order by desde desc limit 1;
  if not found then
    -- primeiro custo do produto: vale também para o que já foi vendido
    insert into public.produto_custos (produto_id, custo, desde) values (new.id, new.preco_custo, '2000-01-01');
  elsif v_ultimo.custo <> new.preco_custo then
    if (v_ultimo.criado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date then
      -- segunda mudança no mesmo dia: é correção de digitação
      update public.produto_custos set custo = new.preco_custo where id = v_ultimo.id;
    else
      insert into public.produto_custos (produto_id, custo) values (new.id, new.preco_custo);
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.tg_produto_custo() from public, anon, authenticated;

create trigger produtos_custo after insert or update of preco_custo on public.produtos
  for each row execute function public.tg_produto_custo();

-- Ponto de partida: o custo de hoje vale para tudo o que já foi vendido.
insert into public.produto_custos (produto_id, custo, desde, criado_em)
select id, preco_custo, '2000-01-01', '2000-01-01' from public.produtos where preco_custo > 0;
