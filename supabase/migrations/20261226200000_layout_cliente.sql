-- LAYOUT DA LOJA: galeria de fotos por cliente (como cada prateleira deve ficar).
-- Só o gestor inclui, troca, ordena e remove. Vendedor vê a dos clientes que ele atende
-- e o motorista a dos clientes das rotas dele. As fotos ficam num bucket PRIVADO.
-- Tabela e bucket novos; nenhum dado existente é alterado.
create table public.cliente_layouts (
  id             uuid primary key default gen_random_uuid(), -- nasce no celular
  cliente_id     uuid not null references public.clientes(id),
  titulo         text not null default '' check (length(titulo) <= 80),
  observacao     text check (length(observacao) <= 1000),
  ordem          integer not null default 0,
  caminho        text not null, -- arquivo no bucket "layouts": <cliente_id>/<uuid>.jpg (foto trocada = caminho novo)
  fotografado_em timestamptz not null default now(),
  ativo          boolean not null default true,
  criado_por     uuid references public.perfis(id) default auth.uid(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);
create index cliente_layouts_cliente_idx on public.cliente_layouts (cliente_id);
create index cliente_layouts_atualizado_idx on public.cliente_layouts (atualizado_em);
create index cliente_layouts_caminho_idx on public.cliente_layouts (caminho);
create trigger tg_cliente_layouts_atualizado before update on public.cliente_layouts
  for each row execute function public.tg_atualizado_em();

-- Quem pode ver o layout de um cliente: a mesma regra dos clientes (vendedor) e das rotas (motorista, últimos 7 dias em diante).
create or replace function public.pode_ver_layout(p_cliente uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_gestor()
    or (public.eh_usuario_ativo() and exists (
          select 1 from public.clientes c where c.id = p_cliente
             and (c.vendedor_id = auth.uid() or c.vendedor_id is null or c.criado_por = auth.uid())))
    or (public.eh_motorista() and exists (
          select 1 from public.rota_paradas rp join public.rotas r on r.id = rp.rota_id
           where rp.cliente_id = p_cliente and rp.ativo and r.ativo and r.motorista_id = auth.uid()
             and r.dia >= (now() at time zone 'America/Sao_Paulo')::date - 7));
$$;
revoke all on function public.pode_ver_layout(uuid) from public, anon;
grant execute on function public.pode_ver_layout(uuid) to authenticated;

alter table public.cliente_layouts enable row level security;
create policy cliente_layouts_select on public.cliente_layouts for select to authenticated
  using (public.pode_ver_layout(cliente_id));
create policy cliente_layouts_insert on public.cliente_layouts for insert to authenticated
  with check (public.eh_gestor());
create policy cliente_layouts_update on public.cliente_layouts for update to authenticated
  using (public.eh_gestor()) with check (public.eh_gestor());
revoke all on public.cliente_layouts from anon, authenticated;
grant select, insert, update on public.cliente_layouts to authenticated;

-- Cliente trocou de vendedor: "toca" nas fotos para o celular do vendedor novo baixar
-- (a sincronização só traz o que mudou).
create or replace function public.tg_clientes_layout_vendedor()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.cliente_layouts set atualizado_em = now() where cliente_id = new.id;
  return null;
end $$;
revoke all on function public.tg_clientes_layout_vendedor() from public, anon, authenticated;
create trigger tg_clientes_layout_vendedor after update of vendedor_id on public.clientes
  for each row when (old.vendedor_id is distinct from new.vendedor_id)
  execute function public.tg_clientes_layout_vendedor();

-- Bucket privado: a foto só abre com login e permissão no cliente.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('layouts', 'layouts', false, 2097152, array['image/jpeg'])
on conflict (id) do nothing;
create policy "layouts_gestor_insere" on storage.objects for insert to authenticated
  with check (bucket_id = 'layouts' and public.eh_gestor());
create policy "layouts_ver" on storage.objects for select to authenticated
  using (bucket_id = 'layouts' and (public.eh_gestor() or exists (
    select 1 from public.cliente_layouts l
     where l.caminho = storage.objects.name and l.ativo and public.pode_ver_layout(l.cliente_id))));
