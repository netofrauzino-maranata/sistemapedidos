# Maranata Pedidos — guia para o Claude que for continuar este sistema

Sistema gerencial da **Maranata Distribuidora** (micro distribuidora de alimentos).
Dono e gestor: Neto. Usuários: gestor e vendedores externos (rua), pelo celular.
Escrito em português. Responda ao Neto em português, de forma prática.

## O que o sistema faz
- Cadastro de produtos (com NCM, CEST, EAN, CFOP, unidade, foto) e controle de **lote e validade**
- Entrada de mercadoria (cria lote, soma estoque, atualiza custo)
- Clientes (CPF/CNPJ, IE, endereço completo, código IBGE), com busca automática por CNPJ (BrasilAPI) e CEP (ViaCEP)
- Pedidos de venda **offline**, com baixa automática de estoque pelo lote que vence primeiro (FEFO)
- PDF do pedido (espelho no modelo do sistema antigo: canhoto, fotos dos itens, código de barras) e catálogo em PDF, gerados no próprio celular
- Relatórios (vendas por dia, vendedor, cliente, produto, positivação)
- Exportação das vendas para o emissor de NF-e (CSV ou JSON). **Não emite nota.**

## Estrutura
```
app/                 PWA (React + Vite + TypeScript + Tailwind 4)
  src/lib/db.ts      banco local do celular (Dexie/IndexedDB): as telas leem daqui
  src/lib/sync.ts    sincronização: envia pendentes, baixa o que mudou (atualizado_em)
  src/lib/pdf.ts     PDF do pedido e do catálogo (jsPDF)
  src/lib/auth.tsx   sessão, perfil (gestor/vendedor/motorista)
  src/pages/         uma tela por arquivo
supabase/migrations/ SQL do banco, em ordem. Toda mudança de banco vira um arquivo novo aqui
supabase/tests/      teste do fluxo de estoque e permissões (rodar num Postgres local)
netlify.toml         deploy (base app/, SPA redirect)
```

## Regras de negócio que não podem quebrar
1. **Estoque é um livro** (`movimentos_estoque`). Saldo = soma dos movimentos. Nunca grave estoque direto.
   Só estas funções do banco mexem em estoque: `salvar_pedido`, `mudar_status_pedido`, `registrar_entrada`, `ajustar_estoque`.
2. **Pedido é idempotente**: o id (UUID) nasce no celular. `salvar_pedido` pode ser chamado de novo com o mesmo pedido sem duplicar nem baixar duas vezes (ele estorna e refaz).
3. Status que baixam estoque: pendente, confirmado, faturado, entregue. Orçamento não baixa. Cancelado devolve.
4. Venda sem saldo **não trava** (vendedor pode estar offline): gera movimento sem lote e o estoque fica negativo, aparecendo como alerta para o gestor.
5. Nada é apagado: cadastros têm `ativo`. Toda tabela sincronizada precisa de `atualizado_em` com trigger.
6. RLS ligado em tudo. Vendedor vê só os clientes dele (ou sem vendedor, ou que ele cadastrou) e só os pedidos dele. Só gestor altera produto, preço, estoque, empresa e usuários.
7. O primeiro usuário que cria conta vira gestor. Os seguintes entram como vendedor **inativo** e o gestor libera em Mais > Usuários.

## Banco (Supabase)
- Projeto: `pedidosmarantadistribuidora` (ref `ncailnkooaexdlpnqyrn`), região São Paulo, plano grátis.
- Para mudar o banco: crie `supabase/migrations/AAAAMMDDHHMMSS_descricao.sql`, teste local, aplique no Supabase e faça commit.
- Teste local (Postgres 16+):
  ```
  createdb teste
  psql -d teste -f supabase/tests/stub_supabase.sql -f supabase/migrations/*.sql
  psql -d teste -f supabase/tests/fluxo_estoque.sql   # procure "esperado" e "ok:"
  ```
- Visão para NF-e: `vw_exportacao_nfe` (uma linha por item, com dados fiscais de cliente e produto).
  Para levar vendas ao emissor: filtre por período e `exportado_nfe_em is null`, gere o arquivo no formato do emissor e chame `marcar_exportado_nfe(ids)`.

## Rodar e publicar o app
```
cd app
cp .env.example .env.local   # URL e chave pública (anon) do Supabase
npm install
npm run dev                  # http://localhost:5173
npm run build                # gera app/dist
```
Deploy: Netlify conectado ao GitHub, lê `netlify.toml`. O repositório é público de propósito: o Netlify grátis bloqueia build de repo privado quando o autor do commit não é membro da conta (commits do Claude). Não há segredo no código; a chave em `app/.env.production` é a pública. Variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` ficam no painel do Netlify.
Netlify: Production branch = `main` (cada deploy de produção gasta créditos; sem créditos, produção pausa). A prévia é branch deploy do ramo de trabalho e não gasta crédito. Se a prévia não atualizar, confira em Build & deploy > Branches and deploy contexts se o ramo de trabalho não virou Production.
Endereço: `pedidos.maranatadistribuidora.com.br` (CNAME no Registro.br apontando para o site do Netlify).
Play Store (futuro): empacotar a PWA como TWA com Bubblewrap; precisa do arquivo `/.well-known/assetlinks.json` em `app/public`.

## Estado em 22/11/2026 (passagem do Túlio para o Neto)
- O projeto passou da conta Claude do Túlio para a conta Claude Pro do Neto. Túlio continua colaborador no GitHub, Supabase e Netlify.
- **Código mais novo NÃO está no `main`.** `main` = produção (atrasada, parada desde 21/11). O código atual está nos ramos `claude/project-thread-9cegvl` (prévia no ar) e `claude/project-thread-tmsxrt` (igual + este guia). Ao começar num ramo novo, faça merge do mais novo desses antes de mexer.
- Netlify: créditos do ciclo acabaram em 22/11 (produção pausada). Prévia grátis que está valendo: https://claude-project-thread-9cegvl--sistemapedidos-bz0r.netlify.app (mesmo Supabase da produção, dados reais). Ramo novo só vira prévia se estiver liberado em Branch deploys (ou "All branches").
- Banco: todas as migrations até `20261122030000` aplicadas no Supabase. Edge Function publicada: `vendasexternas` (sobras `super-service` e `super-responder` podem ser apagadas no painel).
- Aplicar mudança de banco: o aviso de aprovação de escrita do conector Supabase falha no celular. Prefira gerar o SQL e o dono cola no SQL Editor (consulta nova) pelo computador.
- Feito em 22/11: fotos novas dos 91 produtos, 11 categorias com ordem (catálogo e PDF seguem), envio de pedidos ao VendasExternas funcionando (pedido 10 virou atendimento 14201).

## Virada oficial (em andamento desde 06/12/2026)
Feito em 06/12: movimentos de teste apagados (backup no esquema `backup_virada_20261206`), numeração zerada, saldo de estoque e ajustes de clientes importados do sistema antigo, contas a receber (59 títulos importados), PR #5 para `main`. Netlify: Production branch trocado para `main` (antes era o ramo antigo `claude/project-thread-2rlrdv`); domínio `pedidos.maranatadistribuidora.com.br` cadastrado (TXT + CNAME no Registro.br, modo avançado). Falta: HTTPS, Site URL no Supabase Auth, celulares no endereço novo.

Até lá testam na prévia com dados reais em 2 celulares. No dia: apagar movimentos de teste (pedidos, entradas, cargas, pedidos do catálogo e seus movimentos de estoque), manter cadastros (produtos, fotos, categorias, clientes/fornecedores, tabelas, usuários), importar o saldo de estoque novo enviado pelo dono, zerar numeração de pedidos, PR do ramo para `main` (merge pelo dono, gasta créditos do Netlify) e trocar os links do catálogo para o endereço oficial. Fazer só com OK explícito, é irreversível.

## Pendências conhecidas
- VendasExternas recusa item sem estoque lá (erro 130). Aguardando a Alkord liberar venda sem estoque pela API. Não usar `USUARIO_AUTORIZACAO_ESTOQUE` sem confirmação deles.
- De/para de condição: "7/14/21 dias" deve ir para o código 20 do VE; "7/14" não existe lá.
- Cadastros no VE: 1 produto (059) e 7 clientes não subiram (endereço incompleto; 2 com CPF/CNPJ divergente).
- Dados: falta CNPJ de 38 clientes, NCM dos produtos, conferir códigos IBGE, CEP da empresa.
- Domínio `pedidos.maranatadistribuidora.com.br` ainda não ligado (CNAME no Registro.br + domínio no Netlify).
- Vendedor consegue ler `preco_custo` (vem junto no select de produtos). Se o Neto quiser esconder custo, mover para tabela só do gestor.
- Comissão de vendedor não existe ainda.
- Netlify grátis tem ~300 créditos/mês (~15 por deploy de produção). Alternativa estudada: Cloudflare Pages (grátis e permite uso comercial).

## Tabelas de preço
`tabelas_preco` + `tabela_preco_itens` (só exceções: produto sem item usa `preco_venda`). Cliente tem `tabela_preco_id`, que só o gestor muda (trigger).
O pedido no celular usa `mapaPrecos()` de `db.ts`. Tela do gestor: Mais > Tabelas de preço.

## Carga do dia
Tela `/carga` (gestor, `pages/Carga.tsx`): pedidos pendente/confirmado/faturado do período (Início e Final, padrão hoje; as setas andam o período um dia); o gestor desmarca o que não vai (fica salvo só no celular, localStorage pela chave do período: a data, ou `inicio_final`). Relatórios em `lib/carga.ts`: resumo das vendas, itens somados e detalhado por cliente, em PDF (`pdfCarga`), térmica (`cupomCarga`) ou texto. Trocas entram na carga mas não somam no valor. Na térmica, "Itens para carregar" sai como RELATORIO DE CARREGAMENTO (modelo Vendas Mobile, `cupomCarregamento` em `impressora.ts`): itens somados em ordem alfabética com `[ ]` para ticar a caneta, só Qtd, UN e Descrição (sem código). Na aba Resumo da tela dá para ticar item a item (localStorage por dia).

## Relatórios extras
`pages/RelatoriosExtras.tsx` (abas em Relatórios): menu no modelo do sistema antigo (Relatório de vendas, Produtos vendidos detalhe e resumo, Necessidade de compra, Mov. estoque, Estoque, Itens zerados, por categoria, vendedor, cliente, sem compra), aberto por `?r=`. Necessidade de compra (média diária x dias + mínimo - saldo; inclui trocas). PDF genérico `pdfRelatorio` em `pdf.ts`. Categorias (11 grupos criados em 22/11/2026, ordem em `categorias.ordem`, que o catálogo online e o PDF seguem) se organizam em Mais > Categorias de produtos (`pages/Categorias.tsx`, mover produtos em lote). Validade é opcional na entrada.

## Relatório de vendas (painel de decisão)
`pages/PainelVendas.tsx` no topo de `/relatorios?r=vendas`, contas em `lib/painel.ts` (puras), gráfico `components/GraficoVendas.tsx`. Mostra vendido, lucro e margem (só gestor), ritmo de 7 dias, projeção do mês, "O que fazer agora", venda por dia e por dia da semana; a lista de vendas vem depois.
Projeção = vendido + média de cada dia da semana que falta (até 28 dias antes de hoje, dias parados contam zero; precisa de 7 dias de base). Comparação com período anterior só aparece se ele estiver inteiro nos dados (os pedidos do app começam em 06/12/2026).
Meta e despesas por mês em `metas_mes` (migração `20261226190000`, só gestor), digitadas pelo Neto no botão do painel. Nunca invente meta.

## Campo de data
Use sempre `CampoData` (`components/ui.tsx`), nunca `<input type="date">` direto: no iPhone o campo nativo fica mais largo que o espaço e sai do cartão. Valores em R$ não levam `truncate`: dê a linha inteira a eles.

## Margem e top 10 (só gestor)
`pages/RelatoriosMargem.tsx` (`/relatorios?r=margem` e `?r=rankings`), contas em `lib/margem.ts`, gráfico em `components/GraficoMargem.tsx` (SVG, sem biblioteca).
**Margem = lucro / venda, nunca lucro / custo** (regra do Neto). Venda com o desconto do pedido rateado nos itens e sem frete. Trocas, orçamentos e cancelados ficam fora; produto sem custo aparece em aviso e fica fora da margem.
Custo = **custo médio ponderado** na data da venda, em `produto_custos` (migração `20261226180000`, só gestor lê): uma linha por alteração, com data, origem, quantidade e médio resultante. Médio novo = (saldo x médio + entrada x custo) / total; saldo zerado ou negativo assume o custo da entrada; ajuste para mais entra por `produtos.preco_custo` (que continua sendo o ÚLTIMO custo); mudar o cadastro com saldo só registra a data; devolução, venda e estorno não mexem. Tudo por trigger; correção por `corrigir_custo_medio`. Tela em `components/CustoMedio.tsx` (cadastro do produto). Ao zerar/importar saldo em massa por SQL, lembre que ajuste positivo recalcula o médio. Teste: `supabase/tests/custo_medio.sql` depois de `fluxo_estoque.sql`. Sem a tabela no banco, o app usa o último custo.

## Catálogo online
Cada cliente tem `link_token`; `/c/<token>` é página pública (`pages/CatalogoCliente.tsx`, rota tratada em `App.tsx` antes do login). Lê `catalogo_publico(token)` (preço da tabela do cliente, sem custo/estoque) e envia por `enviar_pedido_catalogo` (security definer, limite de 10 envios/hora). Envios ficam em `pedidos_catalogo` (status nova/aprovada/recusada). Tela `Pedidos do catálogo` gera rascunho (`rascunhoDoCatalogo` em `lib/repetir.ts`); ao salvar o pedido marca aprovada e liga `pedido_id`. Principal: link único `/loja` (`catalogo_geral`, preço padrão; `enviar_pedido_catalogo_geral` exige nome e celular, `cliente_id` nulo). Na aprovação o gestor escolhe o cliente (sugestão pelo celular) ou cadastra novo; o pedido usa a tabela do escolhido. Link exclusivo por cliente continua como opção no cadastro.

### Editar catálogo (gestor, Mais > Editar catálogo, `pages/EditarCatalogo.tsx`, rota `/config/catalogo`)
Migração `20261220200000_editar_catalogo`. Regra única para online e PDF (`lib/catalogo.ts`, igual ao SQL): aparece se produto `ativo` + `mostrar_catalogo` e a categoria não tem `mostrar_catalogo = false`. Ordem: `categorias.ordem`, depois `produtos.ordem_catalogo` (vazio vai para o fim, por nome). Setas gravam a lista inteira por `ordenar_categorias(ids)` / `ordenar_produtos_catalogo(ids)` (só gestor). `produtos.destaque` repete o item numa seção "Destaques" no topo do online e do PDF (continua também na categoria). Precisa de internet.

## Editar produto e foto pelo app
Gestor edita tudo em Produtos > (produto) ou cadastra pelo botão Novo produto. Foto enviada vai para o Storage do Supabase (bucket `produtos`, `foto_url`) e tem prioridade sobre o arquivo padrão `public/produtos/<codigo>.webp`; "Voltar à foto padrão" limpa `foto_url`. A descrição aparece no catálogo online (`catalogo_geral`/`catalogo_publico` devolvem `descricao`) e no PDF do catálogo.

## Cliente e fornecedor no mesmo cadastro
`clientes.eh_cliente` / `eh_fornecedor` (pelo menos um). Trigger `tg_clientes_fornecedor` cria/atualiza `fornecedores` com o mesmo id, que é o que a Entrada e o relatório usam. Listas de venda filtram `eh_cliente !== false` (`ehCliente` em `hooks.ts`).

## Impressão térmica
Três modos em `lib/impressora.ts` (config por celular, localStorage): `direto` (`lib/impressoraDireta.ts`: Web Serial sobre Bluetooth clássico, Chrome 138+ no Android, impressora pareada no celular; não existe em WebView nem no iPhone; `requestPort` precisa do filtro SPP, senão o Chrome não pede a permissão "Dispositivos por perto" e a lista abre vazia), `rawbt` (padrão, app RawBT) e `bluetooth` (BLE). No direto a conexão abre e fecha a cada impressão, para outro celular poder usar a impressora.

## Rodapé do cupom
`empresa.rodape_cupom` (gestor edita em Mais > Impressora Bluetooth, vale para todos os celulares). Nulo = `rodape_pedido` + "APP MARANATA PEDIDOS"; vazio = sem mensagem. `rodape_pedido` é só do PDF.

## Integração VendasExternas (emissor fiscal do Neto)
VendasExternas é da Alkord; API em https://api.alkord.com.br, documentação em docs.alkord.com.br (Postman, abrir no navegador).
A API documentada cria/atualiza clientes e produtos. **POST /atendimentos existe sem estar documentado** (testado 22/11/2026) e é usado para enviar pedidos em aberto; a nota continua sendo emitida no painel deles. Leituras não documentadas usadas: /meios_pagamento, /condicoes_pagamento, /vendedores. A API recusa item sem estoque lá (erro 130) mesmo com RESERVAR N; venda sem estoque pela API depende de liberação da Alkord.
- Cadastros: Edge Function `supabase/functions/vendasexternas` (ações `testar` e `sincronizar`). Antes de criar procura lá (REFERENCIA_INTEGRACAO, CPF/CNPJ, código de barras, nome). Se já existia, só vincula (origem `vinculado`) e não sobrescreve. O que criamos (`criado`) é atualizado. Vínculos em `ve_vinculos`, visão `vw_ve_codigos`.
- Ligação de clientes: **Testar conexão** (aba Conexão) também confere todos os clientes pelo CPF/CNPJ e corrige `ve_vinculos` (nunca o cadastro de lá); detalhe por código em `ve_diagnostico`. No envio, se o VendasExternas recusar o cliente, a função religa pelo CPF/CNPJ e tenta uma vez. Pedido com `exportado_nfe_em` preenchido (lançado à mão) não é enviado.
- Chaves (`application-key`/`application-secret`) ficam em `integracao_ve` (RLS sem política, só a função lê). Gestor salva por `salvar_chaves_ve`. Nunca no repositório.
- Pedidos: tela `pages/IntegracaoVE.tsx` (Mais > Integrar com VendasExternas), aba Pedidos: botão Enviar (ação `enviar_pedidos`, grava `ve_pedidos` e `exportado_nfe_em`) ou espelho em texto. Dentro do pedido (gestor), cartão "Nota fiscal" com botão **Emitir NF** (`PedidoDetalhe.tsx`): manda só aquele pedido (`enviar_pedidos` com `auto_cadastrar: true`, que antes envia cliente/produtos ainda não ligados) e mostra o atendimento criado ou o erro. Chamada comum em `lib/ve.ts`; na prévia (endereço com `--`) o app chama a função `vendasexternas-previa` (mesmo código, publicada à parte) para testar mudanças sem afetar a produção; depois do OK, publique o mesmo código como `vendasexternas`. Regra do Neto (08/12/2026): cliente é achado pelo CNPJ e nunca alterado lá (e-mail, pagamento, fiscal); o pedido leva produtos, quantidades e preços do app, sem forma/condição (ficam as do cadastro lá; a do app vai só na observação). De/para de forma, condição e vendedor em `ve_mapa` (aba Conexão), tipo de atendimento em `integracao_ve.tipo_atendimento` (1 pré-venda, 5 pronta entrega).

## Contas a receber
`contas_receber` (títulos) + `recebimentos` (baixas), migração `20261206010000`; visão `vw_contas_receber` (saldo = valor - (pago + desconto - juros), situação aberto/vencido/pago/cancelado). Só gestor (RLS). Título nasce do pedido pelo trigger `tg_pedidos_titulos` (`_gerar_titulos_pedido`): status que baixa estoque, forma que conta como venda (Trocas não), uma parcela por prazo de `parcelas_dias`, número `pedido/parcela-total`. Sem baixa, acompanha o pedido (refaz/cancela); com baixa, não mexe mais. Baixa por `baixar_titulo` (parcial, desconto, juros), estorno por `estornar_recebimento`. Tela `pages/ContasReceber.tsx` (`/receber`, Mais > Contas a receber): abas Resumo (`ContasReceberResumo.tsx`: período, emitido x recebido, posição de hoje, a vencer por faixa, mês a mês 12 meses, recebido por forma, PDF), em aberto/vencidos (filtro de vencimento)/recebidos, baixa em lote, título avulso, PDF; resumo no cadastro do cliente. Lê direto do servidor (precisa de internet). Os 59 títulos em aberto do sistema antigo entraram com `origem = 'importado'` (06/12/2026). Teste: `supabase/tests/contas_receber.sql` depois de `fluxo_estoque.sql`.

## Versão nova no celular (PWA)
`lib/atualizacao.ts` registra o service worker e procura versão nova ao abrir, ao voltar para a tela, ao voltar a internet e a cada 30 min. Com versão nova, `components/AvisoVersao.tsx` recarrega sozinho só no Início (nada digitado lá) e mostra faixa amarela "Atualizar" nas outras telas e no motorista. O catálogo público (`/loja`, `/c/`) não mostra aviso, para o cliente não perder o carrinho. Mais mostra a versão com data e hora (Brasília) da publicação.

## Dados de clientes
O repositório é público: nunca coloque aqui planilhas, scripts de importação ou qualquer dado de clientes.

## Identidade visual
Azul da logo `#00268B` (marca), amarelo `#FFD200` (destaque), vermelho `#E30613` (apoio), fundo `#F4F6FB`.
Fotos dos produtos: `app/public/produtos/<codigo>.webp` (800x800), lidas por `fotoDoProduto` em `lib/fotos.ts`; `foto_url` enviada pelo cadastro tem prioridade. Ao trocar fotos, suba o nome do cache `fotos-padrao-vN` em `vite.config.ts` e apague o antigo em `main.tsx`.
Logo e mascote em `app/public/logo.png` e `app/public/mascote.png` (login, topo do Início). Logo do PDF em `app/src/assets/logo-pdf.jpg`. Ícones do app em `app/public/icon-*.png`.
Fluxos inspirados no app que o Neto usava, mas visual próprio da Maranata.

## Localização do cliente (entrega)
`clientes.latitude/longitude` + `localizacao_em/por/precisao` (migração `20261125040000`). No cadastro, seção "Localização para entrega" (`ClienteForm.tsx`): botão pega o GPS (`pegarPosicao` em `lib/mapa.ts`, funciona offline) e grava na hora no Dexie com `_loc_pendente`; o sync envia por `salvar_localizacao_cliente` (security definer: qualquer usuário ativo que enxerga o cliente salva só a localização). Links Google Maps/Waze no cadastro, no pedido e na Carga (aba Por cliente, com "Rota no Google Maps" de até 10 paradas por link); o texto da carga por cliente leva o link do Maps.

## Motorista (rota de entrega)
Perfil `motorista` (migração `20261207000000_motorista_rotas.sql`, teste `supabase/tests/motorista_rotas.sql` depois de `fluxo_estoque.sql`). `eh_usuario_ativo()` agora exclui motorista, então ele não lê nada do app de vendas (produtos, preços, estoque, pedidos, clientes). O gestor monta a rota na Carga, aba Por cliente, "Enviar rota para o motorista" (ordem com setas; `salvar_rota`, uma rota por dia de carga e motorista; reenviar mantém as entregas marcadas; `cancelar_rota`). Tabelas `rotas` e `rota_paradas` (só gestor lê direto). O motorista abre o app e cai direto em `pages/Motorista.tsx` (App.tsx), que lê `minhas_rotas()` (rotas dos últimos 7 dias: cliente, endereço, GPS, itens e quantidades, sem preço) e marca por `marcar_entrega`; tudo guardado em localStorage (`lib/rota.ts`) para funcionar sem internet. Motorista não sincroniza o Dexie (auth.tsx). Ele também salva a localização de cliente da rota dele (`salvar_localizacao_cliente`). Marcar entrega NÃO muda o status do pedido.
Login sem e-mail: no Login, quem digita só o usuário (sem @) entra com `<usuario>@maranatadistribuidora.com.br` (endereço que só serve de login; o gestor cria o usuário no Supabase em Authentication > Add user com Auto Confirm e muda o perfil para Motorista em Mais > Usuários). Troca de senha dentro do app (Mais e tela do motorista, `components/TrocarSenha.tsx`). Dados pessoais do motorista (CNH etc.) nunca no repositório.

## Layout da loja (fotos por cliente)
Galeria de como cada prateleira do cliente deve ficar. Tabela `cliente_layouts` + bucket PRIVADO `layouts` (`<cliente_id>/<uuid>.jpg`). Só o gestor inclui, troca, ordena e remove (`ativo=false`); vendedor vê a dos clientes dele e o motorista a dos clientes das rotas dele (`pode_ver_layout`). Foto trocada ganha caminho novo.
Código: `lib/layout.ts` (fila offline em `db.layouts`/`db.layoutFotos`, foto reduzida a 1280 px), `components/LayoutLoja.tsx` (miniaturas e tela cheia), `pages/LayoutCliente.tsx` (`/clientes/:id/layout`). Vendedor e motorista guardam as fotos no celular para abrir sem internet; o gestor baixa só quando abre. Trocar o vendedor do cliente "toca" nas fotos (trigger) para o celular novo baixar.
Teste do banco: `supabase/tests/layout_cliente.sql`, depois de `motorista_rotas.sql`.
