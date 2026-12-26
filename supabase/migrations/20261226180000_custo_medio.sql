-- Custo médio ponderado de cada produto, com a data de cada alteração (relatório de margem).
--   médio novo = (saldo que já havia x médio atual + quantidade que entrou x custo dela) / total
--   * saldo zerado ou negativo na hora da entrada: vale o custo do que entrou
--   * ajuste de estoque para mais: entra pelo último custo do cadastro (produtos.preco_custo)
--   * mudar o custo no cadastro: guarda a data; o médio só muda quando entrar mercadoria (ou já, se não há saldo)
--   * devolução de cliente, venda e estorno: não mexem no médio
-- produtos.preco_custo continua sendo o ÚLTIMO custo. Nenhum dado existente é alterado.
-- Só o gestor lê; quem grava são os triggers e corrigir_custo_medio.

create table public.produto_custos (
  id               uuid primary key default gen_random_uuid(),
  produto_id       uuid not null references public.produtos(id),
  origem           text not null check (origem in ('inicial','entrada','ajuste','cadastro','correcao')),
  custo            numeric(12,4) not null check (custo >= 0),  -- custo MÉDIO a partir de "desde"
  custo_anterior   numeric(12,4),                              -- médio que valia antes
  custo_informado  numeric(12,4),                              -- custo da entrada ou o digitado
  quantidade       numeric(12,3),                              -- quanto entrou
  saldo_antes      numeric(12,3),
  entrada_id       uuid references public.entradas(id),
  desde            timestamptz not null default clock_timestamp(),
  usuario_id       uuid references public.perfis(id) default auth.uid(),
  criado_em        timestamptz not null default clock_timestamp()
);
create index produto_custos_produto_idx on public.produto_custos (produto_id, desde desc);

alter table public.produto_custos enable row level security;
create policy produto_custos_gestor on public.produto_custos for select to authenticated using (public.eh_gestor());
revoke all on public.produto_custos from anon, authenticated;
grant select on public.produto_custos to authenticated;

-- Recalcula o médio e guarda a alteração.
create or replace function public._custo_medio(p_produto uuid, p_origem text, p_custo numeric, p_qtd numeric, p_entrada uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_medio numeric;
  v_saldo numeric;
  v_base  numeric;
  v_novo  numeric;
begin
  perform 1 from public.produtos where id = p_produto for update; -- duas entradas ao mesmo tempo não se atropelam
  select custo into v_medio from public.produto_custos where produto_id = p_produto order by desde desc limit 1;
  select coalesce(sum(quantidade), 0) into v_saldo from public.movimentos_estoque where produto_id = p_produto;
  v_base := greatest(v_saldo, 0);
  v_novo := case
    when v_medio is null or v_base = 0 then p_custo
    when p_qtd is null then v_medio
    else round((v_base * v_medio + p_qtd * p_custo) / (v_base + p_qtd), 4) end;
  if p_origem = 'ajuste' and v_novo is not distinct from v_medio then return; end if;
  insert into public.produto_custos (produto_id, origem, custo, custo_anterior, custo_informado, quantidade, saldo_antes, entrada_id, desde)
  values (p_produto, p_origem, v_novo, v_medio, p_custo, p_qtd, v_saldo, p_entrada,
          -- o primeiro custo do produto vale também para o que já foi vendido
          case when v_medio is null then '2000-01-01'::timestamptz else clock_timestamp() end);
end $$;

-- Entrada: roda antes de o estoque somar (registrar_entrada grava o item e depois o movimento).
create or replace function public.tg_custo_entrada()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_tipo text;
begin
  select tipo into v_tipo from public.entradas where id = new.entrada_id;
  if new.custo_unitario > 0 then
    -- avisa tg_custo_cadastro que a mudança de preco_custo a seguir veio desta entrada
    perform set_config('maranata.custo_entrada', new.produto_id::text, true);
  end if;
  if v_tipo <> 'devolucao' and (new.custo_unitario > 0 or v_tipo = 'bonificacao') then
    -- bonificação sem custo só baixa o médio de quem já tem um
    if new.custo_unitario > 0 or exists (select 1 from public.produto_custos where produto_id = new.produto_id) then
      perform public._custo_medio(new.produto_id, 'entrada', new.custo_unitario, new.quantidade, new.entrada_id);
    end if;
  end if;
  return new;
end $$;
create trigger entrada_itens_custo after insert on public.entrada_itens
  for each row execute function public.tg_custo_entrada();

create or replace function public.tg_custo_ajuste()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ultimo numeric;
begin
  select preco_custo into v_ultimo from public.produtos where id = new.produto_id;
  if v_ultimo > 0 then
    perform public._custo_medio(new.produto_id, 'ajuste', v_ultimo, new.quantidade, null);
  end if;
  return new;
end $$;
create trigger movimentos_custo before insert on public.movimentos_estoque
  for each row when (new.tipo = 'ajuste' and new.quantidade > 0) execute function public.tg_custo_ajuste();

create or replace function public.tg_custo_cadastro()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('maranata.custo_entrada', true) = new.id::text then
    perform set_config('maranata.custo_entrada', '', true);
    return new;
  end if;
  if coalesce(new.preco_custo, 0) <= 0 then return new; end if;
  if tg_op = 'UPDATE' then
    if old.preco_custo is not distinct from new.preco_custo then return new; end if;
  end if;
  perform public._custo_medio(new.id, 'cadastro', new.preco_custo, null, null);
  return new;
end $$;
create trigger produtos_custo after insert or update of preco_custo on public.produtos
  for each row execute function public.tg_custo_cadastro();

-- Gestor corrige um médio errado (ex.: entrada digitada com custo errado).
-- Vale desde a última alteração, para as vendas feitas depois dela saírem certas.
create or replace function public.corrigir_custo_medio(p_produto uuid, p_custo numeric)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.produto_custos;
begin
  if not public.eh_gestor() then
    raise exception 'Só o gestor corrige custo' using errcode = '42501';
  end if;
  if p_custo is null or p_custo <= 0 then raise exception 'Informe um custo maior que zero'; end if;
  perform 1 from public.produtos where id = p_produto for update;
  if not found then raise exception 'Produto não encontrado'; end if;
  select * into v from public.produto_custos where produto_id = p_produto order by desde desc limit 1;
  insert into public.produto_custos (produto_id, origem, custo, custo_anterior, custo_informado, desde)
  values (p_produto, 'correcao', p_custo, v.custo, p_custo, coalesce(v.desde + interval '1 millisecond', '2000-01-01'));
end $$;

revoke execute on function public._custo_medio(uuid, text, numeric, numeric, uuid) from public, anon, authenticated;
revoke execute on function public.tg_custo_entrada() from public, anon, authenticated;
revoke execute on function public.tg_custo_ajuste() from public, anon, authenticated;
revoke execute on function public.tg_custo_cadastro() from public, anon, authenticated;
revoke execute on function public.corrigir_custo_medio(uuid, numeric) from public, anon;
grant execute on function public.corrigir_custo_medio(uuid, numeric) to authenticated;

-- Ponto de partida: o custo do cadastro hoje vale para o saldo atual e para o que já foi vendido.
insert into public.produto_custos (produto_id, origem, custo, custo_informado, desde)
select id, 'inicial', preco_custo, preco_custo, '2000-01-01' from public.produtos where preco_custo > 0;
