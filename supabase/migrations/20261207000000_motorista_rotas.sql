-- Perfil MOTORISTA e rota de entrega.
-- O gestor monta a rota na tela Carga (clientes em ordem, com os pedidos de cada um)
-- e envia para um motorista. O motorista só enxerga as rotas dele: clientes da rota
-- (nome, endereço, telefone, localização), itens e quantidades, SEM preços.
-- Ele marca a entrega de cada cliente e pode salvar a localização do cliente da rota.
-- Motorista não lê produtos, preços, estoque, pedidos, clientes fora da rota nem cadastros.

-- 1) Papel motorista -------------------------------------------------------
alter table public.perfis drop constraint if exists perfis_papel_check;
alter table public.perfis add constraint perfis_papel_check
  check (papel in ('gestor','vendedor','motorista'));

-- "Usuário ativo" é quem pode usar o app de vendas (gestor ou vendedor).
-- Motorista fica de fora de TODAS as políticas que usam esta função.
create or replace function public.eh_usuario_ativo()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and ativo and papel <> 'motorista');
$$;

create or replace function public.eh_motorista()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and ativo and papel = 'motorista');
$$;
revoke execute on function public.eh_motorista() from public, anon;
grant execute on function public.eh_motorista() to authenticated;

-- 2) Rotas -----------------------------------------------------------------
-- Uma rota por dia de carga e motorista. dia = o mesmo dia da tela Carga.
create table if not exists public.rotas (
  id            uuid primary key default gen_random_uuid(),
  dia           date not null,
  motorista_id  uuid not null references public.perfis(id),
  observacao    text,
  ativo         boolean not null default true,
  criado_por    uuid references public.perfis(id) default auth.uid(),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create unique index if not exists rotas_dia_motorista_uk on public.rotas (dia, motorista_id) where ativo;

create table if not exists public.rota_paradas (
  id            uuid primary key default gen_random_uuid(),
  rota_id       uuid not null references public.rotas(id),
  ordem         integer not null default 0,
  cliente_id    uuid not null references public.clientes(id),
  pedido_ids    uuid[] not null default '{}',
  ativo         boolean not null default true,
  entregue_em   timestamptz,
  entregue_por  uuid references public.perfis(id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (rota_id, cliente_id)
);
create index if not exists rota_paradas_cliente_idx on public.rota_paradas (cliente_id);

drop trigger if exists rotas_atualizado on public.rotas;
create trigger rotas_atualizado before update on public.rotas
  for each row execute function public.tg_atualizado_em();
drop trigger if exists rota_paradas_atualizado on public.rota_paradas;
create trigger rota_paradas_atualizado before update on public.rota_paradas
  for each row execute function public.tg_atualizado_em();

alter table public.rotas enable row level security;
alter table public.rota_paradas enable row level security;
-- Leitura direta só do gestor. Escrita só pelas funções abaixo.
-- O motorista lê pela função minhas_rotas (só os campos que ele precisa).
drop policy if exists rotas_gestor on public.rotas;
create policy rotas_gestor on public.rotas for select to authenticated using (public.eh_gestor());
drop policy if exists rota_paradas_gestor on public.rota_paradas;
create policy rota_paradas_gestor on public.rota_paradas for select to authenticated using (public.eh_gestor());

-- 3) Gestor salva/atualiza a rota -------------------------------------------
-- p_paradas: [{"cliente_id": "...", "pedido_ids": ["...", ...]}, ...] na ordem da entrega.
-- Reenviar a mesma rota não perde as entregas já marcadas. Cliente que saiu fica inativo.
create or replace function public.salvar_rota(
  p_dia date, p_motorista uuid, p_paradas jsonb, p_observacao text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_rota uuid;
  v_par  jsonb;
  v_ord  bigint;
  v_cli  uuid[] := '{}';
begin
  if not public.eh_gestor() then raise exception 'Só o gestor monta a rota'; end if;
  if not exists (select 1 from public.perfis where id = p_motorista and papel = 'motorista' and ativo) then
    raise exception 'Motorista não encontrado ou bloqueado';
  end if;
  if jsonb_typeof(p_paradas) <> 'array' then raise exception 'Paradas inválidas'; end if;

  select id into v_rota from public.rotas where dia = p_dia and motorista_id = p_motorista and ativo;
  if v_rota is null then
    insert into public.rotas (dia, motorista_id, observacao) values (p_dia, p_motorista, p_observacao)
    returning id into v_rota;
  else
    update public.rotas set observacao = p_observacao where id = v_rota;
  end if;

  for v_par, v_ord in select e, o from jsonb_array_elements(p_paradas) with ordinality as t(e, o) loop
    v_cli := v_cli || (v_par->>'cliente_id')::uuid;
    insert into public.rota_paradas (rota_id, ordem, cliente_id, pedido_ids, ativo)
    values (v_rota, v_ord, (v_par->>'cliente_id')::uuid,
            coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(v_par->'pedido_ids') x), '{}'), true)
    on conflict (rota_id, cliente_id) do update
      set ordem = excluded.ordem, pedido_ids = excluded.pedido_ids, ativo = true;
  end loop;

  update public.rota_paradas set ativo = false
   where rota_id = v_rota and ativo and not (cliente_id = any (v_cli));
  return v_rota;
end $$;

create or replace function public.cancelar_rota(p_rota uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_gestor() then raise exception 'Só o gestor mexe na rota'; end if;
  update public.rotas set ativo = false where id = p_rota;
end $$;

-- 4) Motorista lê as rotas dele (últimos 7 dias em diante) -----------------
create or replace function public.minhas_rotas()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'dia', r.dia, 'observacao', r.observacao,
    'paradas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', rp.id, 'ordem', rp.ordem, 'entregue_em', rp.entregue_em,
        'cliente', jsonb_build_object(
          'id', c.id, 'codigo', c.codigo, 'razao_social', c.razao_social, 'nome_fantasia', c.nome_fantasia,
          'telefone', c.telefone, 'whatsapp', c.whatsapp, 'contato', c.contato,
          'cep', c.cep, 'logradouro', c.logradouro, 'numero', c.numero, 'complemento', c.complemento,
          'bairro', c.bairro, 'cidade', c.cidade, 'uf', c.uf,
          'latitude', c.latitude, 'longitude', c.longitude),
        'pedidos', (select coalesce(jsonb_agg(p.numero order by p.numero), '[]')
                      from public.pedidos p where p.id = any (rp.pedido_ids) and p.status <> 'cancelado'),
        'itens', (select coalesce(jsonb_agg(jsonb_build_object(
                      'codigo', x.codigo, 'nome', x.nome, 'unidade', x.unidade, 'quantidade', x.qtd) order by x.nome), '[]')
                    from (select pr.codigo, pr.nome, pr.unidade, sum(pi.quantidade) qtd
                            from public.pedidos p
                            join public.pedido_itens pi on pi.pedido_id = p.id
                            join public.produtos pr on pr.id = pi.produto_id
                           where p.id = any (rp.pedido_ids) and p.status <> 'cancelado'
                           group by pr.codigo, pr.nome, pr.unidade) x)
      ) order by rp.ordem), '[]')
      from public.rota_paradas rp join public.clientes c on c.id = rp.cliente_id
      where rp.rota_id = r.id and rp.ativo)
  ) order by r.dia desc), '[]')
  from public.rotas r
  where public.eh_motorista() and r.motorista_id = auth.uid() and r.ativo
    and r.dia >= (now() at time zone 'America/Sao_Paulo')::date - 7;
$$;

-- 5) Motorista (ou gestor) marca/desmarca a entrega --------------------------
create or replace function public.marcar_entrega(
  p_parada uuid, p_entregue boolean, p_quando timestamptz default null)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not (public.eh_gestor() or public.eh_motorista()) then raise exception 'Usuário sem permissão'; end if;
  update public.rota_paradas rp set
    entregue_em  = case when p_entregue then least(coalesce(p_quando, now()), now()) end,
    entregue_por = case when p_entregue then auth.uid() end
   where rp.id = p_parada
     and exists (select 1 from public.rotas r where r.id = rp.rota_id and r.ativo
                 and (public.eh_gestor() or r.motorista_id = auth.uid()));
  return found;
end $$;

-- 6) Localização: o motorista também salva, mas só de cliente das rotas dele --
create or replace function public.salvar_localizacao_cliente(
  p_cliente uuid, p_latitude numeric, p_longitude numeric, p_precisao integer default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  if not (public.eh_usuario_ativo() or public.eh_motorista()) then raise exception 'Usuário sem permissão'; end if;
  if (p_latitude is null) <> (p_longitude is null) then raise exception 'Localização incompleta'; end if;
  if p_latitude is not null and (p_latitude not between -90 and 90 or p_longitude not between -180 and 180) then
    raise exception 'Localização inválida';
  end if;
  select true into v_ok from public.clientes c
   where c.id = p_cliente
     and (public.eh_gestor()
          or (public.eh_usuario_ativo() and (c.vendedor_id = auth.uid() or c.vendedor_id is null or c.criado_por = auth.uid()))
          or (public.eh_motorista() and exists (
                select 1 from public.rota_paradas rp join public.rotas r on r.id = rp.rota_id
                 where rp.cliente_id = c.id and rp.ativo and r.ativo and r.motorista_id = auth.uid())));
  if v_ok is null then return false; end if;
  update public.clientes set
    latitude = round(p_latitude, 7), longitude = round(p_longitude, 7),
    localizacao_precisao = case when p_latitude is null then null else p_precisao end,
    localizacao_em = case when p_latitude is null then null else now() end,
    localizacao_por = case when p_latitude is null then null else auth.uid() end
   where id = p_cliente;
  return true;
end $$;

revoke all on function public.salvar_rota(date, uuid, jsonb, text) from public, anon;
revoke all on function public.cancelar_rota(uuid) from public, anon;
revoke all on function public.minhas_rotas() from public, anon;
revoke all on function public.marcar_entrega(uuid, boolean, timestamptz) from public, anon;
revoke all on function public.salvar_localizacao_cliente(uuid, numeric, numeric, integer) from public, anon;
grant execute on function public.salvar_rota(date, uuid, jsonb, text) to authenticated;
grant execute on function public.cancelar_rota(uuid) to authenticated;
grant execute on function public.minhas_rotas() to authenticated;
grant execute on function public.marcar_entrega(uuid, boolean, timestamptz) to authenticated;
grant execute on function public.salvar_localizacao_cliente(uuid, numeric, numeric, integer) to authenticated;
