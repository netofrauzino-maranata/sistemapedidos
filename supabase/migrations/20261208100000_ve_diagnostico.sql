-- Diagnóstico da integração VendasExternas: a Edge Function guarda aqui o retorno
-- bruto de consultas à API deles (só a função escreve; ninguém do app lê).
create table if not exists public.ve_diagnostico (id bigserial primary key, criado_em timestamptz not null default now(), dados jsonb);
alter table public.ve_diagnostico enable row level security;
revoke all on public.ve_diagnostico from anon, authenticated;
