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
  depois de gravar a entrega, cria o Lead com anúncio, conjunto e campanha de
  origem para mensagens de Meta Cloud ou Gupshup que têm ID do anúncio e não
  têm `ctwa_clid`. Usa as mesmas condições do caminho de produção: conexão e
  número em produção, entrega recebida depois da ativação.
- `apps/api/src/inbound-webhooks/inbound-webhook-observation.service.ts`:
  chama o serviço acima logo depois de preparar a produção, dentro de um
  `try/catch` (uma falha aqui nunca derruba a entrega). A dependência é
  `@Optional()`.
- `apps/api/src/inbound-webhooks/inbound-webhooks.module.ts`: registra o
  serviço e importa o `LeadsModule`.
- Teste: `apps/api/test/inbound-webhooks/ad-lead-without-click.test.ts`.

**O que não muda:**

- O parser continua classificando a mensagem como `ignored_no_ctwa`.
- Nada é enviado à Meta: nenhum `ConversionEventLog` é criado. O lead fica
  sem `ctwaClid`, então o `ProviderConversionPaidLeadResolver` devolve
  `paid_attribution_missing` e nenhuma regra (Compra, Lead qualificado,
  ClickSign/n8n) o envia.
- Se o contato já é lead, nada é alterado.
- Se ele clicar depois num anúncio com `ctwa_clid`, o caminho normal atualiza
  o lead e envia o LeadSubmitted.
- Os números de "conversas" por anúncio vêm dos LeadSubmitted enviados, então
  esses leads aparecem na lista de Leads (atribuição paga, com o anúncio) e
  nas contagens de leads por campanha, mas não somam em conversas enviadas à
  Meta.

**Sem migration e sem variável nova.** Vale só para mensagens recebidas depois
do deploy; as anteriores não são reprocessadas.

**Ao atualizar da PalmUP:** se houver conflito nos dois arquivos alterados,
mantenha a versão da PalmUP e reaplique as poucas linhas marcadas com
"Personalização SIGNA". Rode o teste acima.
