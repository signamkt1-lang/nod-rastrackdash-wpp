# Personalizações do fork SIGNA

Este fork (`signamkt1-lang/nod-rastrackdash-wpp`) segue o repositório oficial
da PalmUP (`samoskito/nod-rastrackdash-wpp`). Abaixo estão as mudanças que só
existem aqui. Ao trazer uma versão nova da PalmUP, faça merge (nunca rebase) e
confira que cada item continua funcionando.

## Lead de anúncio sem ctwa_clid (18/12/2026)

**Problema:** a Meta não envia o `ctwa_clid` de quem está na União Europeia.
A mensagem chega com o ID do anúncio (`referral.source_id`), mas o produto
oficial descarta tudo o que vem sem o clique (`ignored_no_ctwa` /
`ctwa_missing`). Esses leads não apareciam no painel.

**O que mudou:**

- `apps/api/src/inbound-webhooks/ad-lead-without-click.service.ts` (novo):
  depois de gravar a entrega, cria (só cria, nunca atualiza) o Lead com anúncio, conjunto e campanha de
  origem para mensagens de Meta Cloud ou Gupshup que têm ID do anúncio e não
  têm `ctwa_clid`. Usa as mesmas condições do caminho de produção: conexão e
  número em produção, entrega recebida depois da ativação.
- `apps/api/src/inbound-webhooks/inbound-webhook-observation.service.ts`:
  chama o serviço acima logo depois de preparar a produção, dentro de um
  `try/catch` (uma falha aqui nunca derruba a entrega). A dependência é
  `@Optional()`.
- `apps/api/src/inbound-webhooks/inbound-webhooks.module.ts`: registra o
  serviço.
- Teste: `apps/api/test/inbound-webhooks/ad-lead-without-click.test.ts`.

**O que não muda:**

- O parser continua classificando a mensagem como `ignored_no_ctwa`.
- Nada é enviado à Meta. Este serviço não cria `ConversionEventLog`, e o
  lead fica sem `ctwaClid`, o que já bloqueia todos os caminhos de envio do
  produto:
  - regras de webhook/CRM (Compra, Lead qualificado, ClickSign/n8n):
    `ProviderConversionPaidLeadResolver` devolve `paid_attribution_missing`;
  - conversão manual no painel: `manual-conversion.service.ts` marca
    `missing_click` e não envia;
  - última trava antes da Meta: `meta-capi.adapter.ts` recusa qualquer evento
    sem `ctwa_clid` (`MissingCtwaClid`).
- Se o contato já é lead, nada é alterado.
- Se ele clicar depois num anúncio com `ctwa_clid`, o caminho normal atualiza
  o lead e envia o LeadSubmitted.
- Onde aparecem: na lista de Leads (filtro "pago" aceita lead com anúncio) e
  nos recortes por campanha/conjunto/anúncio, que usam a atribuição do
  primeiro contato e, sem LeadSubmitted, caem no anúncio gravado no lead
  (`lead-cohort.ts`, `firstContactAttribution`). Não somam nos números de
  "conversas", que contam LeadSubmitted enviados à Meta.
- Vendas desses leads (ClickSign, n8n etc.) continuam ignoradas pela regra
  (`paid_attribution_missing`) e não entram em relatório de vendas.
- Vale para todos os workspaces da instância com Meta Cloud ou Gupshup em
  produção, não só um cliente.

**Sem migration e sem variável nova.** Vale só para mensagens recebidas depois
do deploy; as anteriores não são reprocessadas.

**Ao atualizar da PalmUP:** se houver conflito nos dois arquivos alterados,
mantenha a versão da PalmUP e reaplique as poucas linhas marcadas com
"Personalização SIGNA". Rode o teste acima.

## Um LeadSubmitted por clique no anúncio (18/12/2026)

**Problema:** quem clica no anúncio e manda várias mensagens seguidas recebe o
mesmo `ctwa_clid` em cada uma. O produto oficial só evita repetir o Lead quando
ele vem de outro número ou de outra regra; no mesmo número cada mensagem virava
um LeadSubmitted enviado à Meta (no cliente da advocacia, 4 envios a mais em 93
num dia e meio).

**O que mudou:**

- `apps/api/src/conversion-events/lead-lifetime-conversion-guard.ts`: novo
  motivo `lead_already_converted_same_click`. Na entrada do anúncio
  (`ctwa_entry`), no mesmo número e pixel, um registro anterior com o mesmo
  `ctwa_clid` bloqueia o novo. Clique novo (outro anúncio) continua sendo
  enviado. Os outros caminhos (regras, manual, diagnóstico) não passam o clique
  e ficam como antes.
- `apps/api/src/conversion-events/conversion-events.service.ts`: passa o
  `ctwaClid` para a trava e mostra o motivo em Eventos Meta.
- `apps/web/src/app/(app)/settings/provider-conversion-labels.ts`: texto do
  motivo.
- Testes: `apps/api/test/conversion-events/lead-same-click.test.ts` e o caso
  "keeps the historical per-connection entry semantics on the same number" de
  `apps/api/test/fase6-envio-meta/provider-conversion-cross-number-dedupe.test.ts`,
  que agora espera o bloqueio do mesmo clique.

A mensagem repetida continua registrada (não elegível) e conta como conversa
nos relatórios, como os outros bloqueios dessa trava; só não vai para a Meta.
Sem migration e sem variável nova. Os envios repetidos feitos antes do deploy
não são desfeitos.

**Ao atualizar da PalmUP:** é o trecho com mais chance de conflito
(`lead-lifetime-conversion-guard.ts`). Reaplique as linhas marcadas com
"Personalização SIGNA" e rode os dois testes acima.
