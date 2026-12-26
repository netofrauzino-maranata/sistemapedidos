-- Teste da galeria de layout por cliente. Rode depois de motorista_rotas.sql.
-- 0a = gestor, 0b = vendedor, 0d = motorista (rota com os clientes ...01 e ...09).
\set ON_ERROR_STOP 1
reset role;
grant usage on schema storage to authenticated;
grant select, insert on storage.objects to authenticated;
alter table storage.objects enable row level security;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
insert into public.clientes (id, razao_social, vendedor_id) values
 ('22222222-0000-0000-0000-0000000000e1','Cliente do vendedor','00000000-0000-0000-0000-00000000000b'),
 ('22222222-0000-0000-0000-0000000000e2','Cliente do gestor','00000000-0000-0000-0000-00000000000a');
insert into storage.objects (bucket_id, name) values ('layouts','e1/a.jpg'),('layouts','e2/a.jpg'),('layouts','09/a.jpg'),('layouts','e1/velha.jpg');
insert into public.cliente_layouts (id, cliente_id, titulo, caminho, ativo) values
 ('99999999-0000-0000-0000-0000000000e1','22222222-0000-0000-0000-0000000000e1','Prateleira A','e1/a.jpg',true),
 ('99999999-0000-0000-0000-0000000000e2','22222222-0000-0000-0000-0000000000e2','Prateleira A','e2/a.jpg',true),
 ('99999999-0000-0000-0000-000000000009','22222222-0000-0000-0000-000000000009','Prateleira A','09/a.jpg',true),
 ('99999999-0000-0000-0000-0000000000e3','22222222-0000-0000-0000-0000000000e1','Removida','e1/velha.jpg',false);
select 'gestor vê (esperado 4 e 4)' t, (select count(*) from public.cliente_layouts), (select count(*) from storage.objects where bucket_id='layouts');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select 'vendedor vê as fotos dele e as sem vendedor (esperado 09/a.jpg,e1/a.jpg)' t, string_agg(name, ',' order by name) from storage.objects where bucket_id='layouts';
update public.cliente_layouts set titulo = 'x';
do $$ begin
  insert into public.cliente_layouts (cliente_id, caminho) values ('22222222-0000-0000-0000-0000000000e1','x');
  raise exception 'FALHOU: vendedor incluiu foto';
exception when insufficient_privilege then raise notice 'ok: vendedor não inclui foto'; end $$;
do $$ begin
  insert into storage.objects (bucket_id, name) values ('layouts','x');
  raise exception 'FALHOU: vendedor enviou arquivo';
exception when insufficient_privilege then raise notice 'ok: vendedor não envia arquivo'; end $$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
select 'motorista vê só a da rota (esperado 09/a.jpg)' t, string_agg(name, ',') from storage.objects where bucket_id='layouts';
select 'linhas do motorista (esperado 1)' t, count(*) from public.cliente_layouts;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select 'vendedor não alterou nada (esperado 0)' t, count(*) from public.cliente_layouts where titulo = 'x';
select max(atualizado_em) as antes from public.cliente_layouts \gset
update public.clientes set vendedor_id = '00000000-0000-0000-0000-00000000000b' where id = '22222222-0000-0000-0000-0000000000e2';
select 'troca de vendedor toca na foto (esperado true)' t, atualizado_em > :'antes' from public.cliente_layouts where id = '99999999-0000-0000-0000-0000000000e2';
reset role;
set role anon;
do $$ begin
  perform 1 from public.cliente_layouts;
  raise exception 'FALHOU: anônimo leu';
exception when insufficient_privilege then raise notice 'ok: sem login não vê'; end $$;
reset role;
