-- Teste de contas a receber. Rode depois de fluxo_estoque.sql, no mesmo banco.
\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);

-- pedido 1 (faturado, sem condição) já tem 1 título; o 3 (cancelado) nenhum
select 'títulos do pedido 1 (esperado 1 de 310.80)' t, count(*), sum(valor) from public.vw_contas_receber where pedido_id='44444444-0000-0000-0000-000000000001' and ativo;
select 'títulos do pedido 3 cancelado (esperado 0)' t, count(*) from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000003' and ativo;

-- pedido novo em 3 parcelas 7/14/21 de 100,00: 33,33 + 33,33 + 33,34
select numero from public.salvar_pedido(jsonb_build_object('id','44444444-0000-0000-0000-000000000010','cliente_id','22222222-0000-0000-0000-000000000001',
 'data_pedido','2026-12-01T12:00:00-03:00','condicao_pagamento_id',(select id from public.condicoes_pagamento where parcelas_dias='{7,14,21}' limit 1),
 'itens',jsonb_build_array(jsonb_build_object('produto_id','11111111-0000-0000-0000-000000000001','quantidade',4,'preco_unitario',25))));
select 'parcelas (esperado 3: 08/12 33.33, 15/12 33.33, 22/12 33.34)' t, numero, vencimento, valor from public.vw_contas_receber
 where pedido_id='44444444-0000-0000-0000-000000000010' and ativo order by parcela;
-- reenvio do mesmo pedido com outro total refaz os títulos, sem duplicar
select numero from public.salvar_pedido(jsonb_build_object('id','44444444-0000-0000-0000-000000000010','cliente_id','22222222-0000-0000-0000-000000000001',
 'data_pedido','2026-12-01T12:00:00-03:00','condicao_pagamento_id',(select id from public.condicoes_pagamento where parcelas_dias='{7,14,21}' limit 1),
 'itens',jsonb_build_array(jsonb_build_object('produto_id','11111111-0000-0000-0000-000000000001','quantidade',6,'preco_unitario',25))));
select 'após reenvio (esperado 3 ativos somando 150)' t, count(*), sum(valor) from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo;

-- baixa parcial, depois o resto com desconto
select valor from public.baixar_titulo((select id from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo and parcela=1), 30, '2026-12-08', null, 0, 0, 'parcial');
select 'saldo parcela 1 (esperado 20.00, aberto/vencido)' t, saldo, situacao from public.vw_contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo and parcela=1;
do $$ begin
  perform public.baixar_titulo((select id from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo and parcela=1), 25, null, null, 0, 0, null);
  raise exception 'FALHOU: aceitou baixa maior que o saldo';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if;
  raise notice 'ok: recusou baixa maior que o saldo';
end $$;
select valor from public.baixar_titulo((select id from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo and parcela=1), 19.50, null, null, 0.50, 0, null);
select 'parcela 1 (esperado pago, saldo 0)' t, situacao, saldo from public.vw_contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo and parcela=1;

-- com baixa, mudar o pedido não mexe mais nos títulos
select status from public.mudar_status_pedido('44444444-0000-0000-0000-000000000010','cancelado');
select 'títulos após cancelar pedido com baixa (esperado 3)' t, count(*) from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo;

-- estorno devolve o saldo
select public.estornar_recebimento((select id from public.recebimentos where observacao='parcial'));
select 'parcela 1 após estorno (esperado 30.00)' t, saldo from public.vw_contas_receber where pedido_id='44444444-0000-0000-0000-000000000010' and ativo and parcela=1;

-- Trocas não geram título
insert into public.formas_pagamento (nome, conta_como_venda) select 'Trocas', false where not exists (select 1 from public.formas_pagamento where conta_como_venda = false);
select numero from public.salvar_pedido(jsonb_build_object('id','44444444-0000-0000-0000-000000000011','cliente_id','22222222-0000-0000-0000-000000000001',
 'forma_pagamento_id',(select id from public.formas_pagamento where conta_como_venda = false limit 1),
 'itens',jsonb_build_array(jsonb_build_object('produto_id','11111111-0000-0000-0000-000000000001','quantidade',1,'preco_unitario',25))));
select 'títulos de troca (esperado 0)' t, count(*) from public.contas_receber where pedido_id='44444444-0000-0000-0000-000000000011';

-- vendedor não vê nem baixa
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select 'títulos que João vê (esperado 0)' t, count(*) from public.vw_contas_receber;
do $$ begin
  perform public.baixar_titulo((select id from public.contas_receber limit 1), 1);
  raise exception 'FALHOU';
exception when insufficient_privilege then raise notice 'ok: vendedor não dá baixa';
end $$;
