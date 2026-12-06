-- Contas a receber: títulos (parcelas) e recebimentos (baixas).
-- O título nasce sozinho do pedido de venda (pendente, confirmado, faturado ou
-- entregue), uma parcela por prazo da condição de pagamento. Trocas não geram.
-- Enquanto nenhuma parcela do pedido tiver baixa, os títulos acompanham o
-- pedido (valor, cliente, condição, cancelamento). Depois da primeira baixa o
-- gestor ajusta à mão. Só o gestor vê e mexe. Saldo = valor - baixas.

create table public.contas_receber (
  id                    uuid primary key default gen_random_uuid(),
  numero                text not null,
  cliente_id            uuid not null references public.clientes(id),
  pedido_id             uuid references public.pedidos(id),
  parcela               int not null default 1,
  parcelas              int not null default 1,
  emissao               date not null default current_date,
  vencimento            date not null,
  valor                 numeric(14,2) not null check (valor > 0),
  forma_pagamento_id    uuid references public.formas_pagamento(id),
  condicao_pagamento_id uuid references public.condicoes_pagamento(id),
  origem                text not null default 'manual' check (origem in ('pedido','manual','importado')),
  observacao            text,
  ativo                 boolean not null default true,
  criado_por            uuid references public.perfis(id) default auth.uid(),
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now()
);
create index contas_receber_cliente_idx on public.contas_receber (cliente_id);
create index contas_receber_pedido_idx on public.contas_receber (pedido_id);
create index contas_receber_venc_idx on public.contas_receber (vencimento);

create table public.recebimentos (
  id                 uuid primary key default gen_random_uuid(),
  conta_id           uuid not null references public.contas_receber(id),
  data               date not null default current_date,
  valor              numeric(14,2) not null default 0 check (valor >= 0),
  desconto           numeric(14,2) not null default 0 check (desconto >= 0),
  juros              numeric(14,2) not null default 0 check (juros >= 0),
  forma_pagamento_id uuid references public.formas_pagamento(id),
  observacao         text,
  estornado          boolean not null default false,
  usuario_id         uuid references public.perfis(id) default auth.uid(),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);
create index recebimentos_conta_idx on public.recebimentos (conta_id);

create trigger tg_contas_receber_atualizado before update on public.contas_receber
  for each row execute function public.tg_atualizado_em();
create trigger tg_recebimentos_atualizado before update on public.recebimentos
  for each row execute function public.tg_atualizado_em();

alter table public.contas_receber enable row level security;
alter table public.recebimentos enable row level security;
create policy contas_receber_gestor on public.contas_receber for all to authenticated
  using (public.eh_gestor()) with check (public.eh_gestor());
create policy recebimentos_gestor_select on public.recebimentos for select to authenticated
  using (public.eh_gestor());
-- baixa e estorno só pelas funções abaixo

-- Quanto cada baixa abate do título: o pago mais o desconto, menos juros/multa.
create or replace view public.vw_contas_receber with (security_invoker = true) as
select c.*,
       cl.codigo as cliente_codigo, cl.razao_social as cliente_nome, cl.nome_fantasia as cliente_fantasia,
       p.numero as pedido_numero,
       coalesce(b.abatido, 0) as abatido,
       coalesce(b.recebido, 0) as recebido,
       b.ultima_baixa,
       greatest(c.valor - coalesce(b.abatido, 0), 0) as saldo,
       case when not c.ativo then 'cancelado'
            when c.valor - coalesce(b.abatido, 0) <= 0.004 then 'pago'
            when c.vencimento < (now() at time zone 'America/Sao_Paulo')::date then 'vencido'
            else 'aberto' end as situacao
  from public.contas_receber c
  join public.clientes cl on cl.id = c.cliente_id
  left join public.pedidos p on p.id = c.pedido_id
  left join lateral (
    select sum(r.valor + r.desconto - r.juros) as abatido, sum(r.valor) as recebido, max(r.data) as ultima_baixa
      from public.recebimentos r where r.conta_id = c.id and not r.estornado
  ) b on true;

-- Gera (ou refaz) os títulos de um pedido.
create or replace function public._gerar_titulos_pedido(p_pedido uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_p      public.pedidos;
  v_dias   int[];
  v_n      int;
  v_parte  numeric;
  v_soma   numeric := 0;
  v_valor  numeric;
  v_data   date;
  i        int;
begin
  select * into v_p from public.pedidos where id = p_pedido;
  if not found then return; end if;

  -- com baixa registrada, não mexe mais sozinho
  if exists (select 1 from public.recebimentos r join public.contas_receber c on c.id = r.conta_id
              where c.pedido_id = p_pedido and not r.estornado) then
    return;
  end if;

  update public.contas_receber set ativo = false where pedido_id = p_pedido and ativo;

  if v_p.status not in ('pendente','confirmado','faturado','entregue') or coalesce(v_p.total, 0) <= 0 then
    return;
  end if;
  if exists (select 1 from public.formas_pagamento f where f.id = v_p.forma_pagamento_id and f.conta_como_venda = false) then
    return;
  end if;

  select parcelas_dias into v_dias from public.condicoes_pagamento where id = v_p.condicao_pagamento_id;
  if v_dias is null or cardinality(v_dias) = 0 then v_dias := array[0]; end if;
  v_n := cardinality(v_dias);
  v_parte := round(v_p.total / v_n, 2);
  v_data := (v_p.data_pedido at time zone 'America/Sao_Paulo')::date;

  for i in 1..v_n loop
    v_valor := case when i = v_n then v_p.total - v_soma else v_parte end;
    v_soma := v_soma + v_valor;
    insert into public.contas_receber (numero, cliente_id, pedido_id, parcela, parcelas, emissao, vencimento,
                                       valor, forma_pagamento_id, condicao_pagamento_id, origem, criado_por)
    values (v_p.numero || '/' || i || '-' || v_n, v_p.cliente_id, p_pedido, i, v_n, v_data, v_data + v_dias[i],
            v_valor, v_p.forma_pagamento_id, v_p.condicao_pagamento_id, 'pedido', v_p.vendedor_id);
  end loop;
end $$;
revoke all on function public._gerar_titulos_pedido(uuid) from public, anon, authenticated;

create or replace function public.tg_pedidos_titulos()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (old.status, old.total, old.cliente_id, old.forma_pagamento_id, old.condicao_pagamento_id, old.data_pedido)
                      is not distinct from
                      (new.status, new.total, new.cliente_id, new.forma_pagamento_id, new.condicao_pagamento_id, new.data_pedido) then
    return new;
  end if;
  perform public._gerar_titulos_pedido(new.id);
  return new;
end $$;
revoke all on function public.tg_pedidos_titulos() from public, anon, authenticated;
create trigger tg_pedidos_titulos after insert or update on public.pedidos
  for each row execute function public.tg_pedidos_titulos();

-- Baixa (total ou parcial) de um título.
create or replace function public.baixar_titulo(p_conta uuid, p_valor numeric, p_data date default null,
  p_forma uuid default null, p_desconto numeric default 0, p_juros numeric default 0, p_obs text default null)
returns public.recebimentos language plpgsql security definer set search_path = public as $$
declare
  v_saldo numeric;
  v_ativo boolean;
  v_r     public.recebimentos;
begin
  if not public.eh_gestor() then
    raise exception 'Só o gestor dá baixa' using errcode = '42501';
  end if;
  perform 1 from public.contas_receber where id = p_conta for update;
  if not found then raise exception 'Título não encontrado'; end if;
  select saldo, ativo into v_saldo, v_ativo from public.vw_contas_receber where id = p_conta;
  if not v_ativo then raise exception 'Título cancelado'; end if;
  if coalesce(p_valor, 0) < 0 or coalesce(p_desconto, 0) < 0 or coalesce(p_juros, 0) < 0 then
    raise exception 'Valores não podem ser negativos';
  end if;
  if coalesce(p_valor, 0) + coalesce(p_desconto, 0) <= 0 then
    raise exception 'Informe o valor recebido';
  end if;
  if coalesce(p_valor, 0) + coalesce(p_desconto, 0) - coalesce(p_juros, 0) > v_saldo + 0.005 then
    raise exception 'Valor maior que o saldo do título (R$ %)', to_char(v_saldo, 'FM999G999G990D00');
  end if;
  insert into public.recebimentos (conta_id, data, valor, desconto, juros, forma_pagamento_id, observacao)
  values (p_conta, coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date), coalesce(p_valor, 0),
          coalesce(p_desconto, 0), coalesce(p_juros, 0), p_forma, nullif(trim(p_obs), ''))
  returning * into v_r;
  update public.contas_receber set atualizado_em = now() where id = p_conta;
  return v_r;
end $$;

create or replace function public.estornar_recebimento(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_conta uuid;
begin
  if not public.eh_gestor() then
    raise exception 'Só o gestor estorna' using errcode = '42501';
  end if;
  update public.recebimentos set estornado = true where id = p_id and not estornado returning conta_id into v_conta;
  if v_conta is null then raise exception 'Baixa não encontrada ou já estornada'; end if;
  update public.contas_receber set atualizado_em = now() where id = v_conta;
end $$;

revoke all on function public.baixar_titulo(uuid, numeric, date, uuid, numeric, numeric, text) from public, anon;
revoke all on function public.estornar_recebimento(uuid) from public, anon;
grant execute on function public.baixar_titulo(uuid, numeric, date, uuid, numeric, numeric, text) to authenticated;
grant execute on function public.estornar_recebimento(uuid) to authenticated;
grant select on public.vw_contas_receber to authenticated;

-- Pedidos que já existem e ainda não têm título
select public._gerar_titulos_pedido(p.id)
  from public.pedidos p
 where p.status in ('pendente','confirmado','faturado','entregue')
   and not exists (select 1 from public.contas_receber c where c.pedido_id = p.id);
