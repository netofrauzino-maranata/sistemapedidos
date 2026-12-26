-- Mensagem do rodapé do cupom térmico, editável pelo gestor em Mais > Impressora Bluetooth.
-- Nulo = padrão (rodapé do PDF + "APP MARANATA PEDIDOS"). Vazio = sem mensagem.
alter table public.empresa add column if not exists rodape_cupom text;
