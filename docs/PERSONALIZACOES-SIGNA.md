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
