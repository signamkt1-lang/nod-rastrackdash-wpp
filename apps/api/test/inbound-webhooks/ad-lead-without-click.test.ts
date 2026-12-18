import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/config/deployment-config", () => ({
  parseInboundWebhooksConfig: (env: Record<string, string>) => ({
    enabled: env.INBOUND_WEBHOOKS_ENABLED !== "false",
    productionEnabled: env.INBOUND_WEBHOOK_PRODUCTION_ENABLED !== "false",
  }),
}));

import { Prisma } from "@prisma/client";
import {
  AdLeadWithoutClickService,
  formatPhoneDisplay,
} from "../../src/inbound-webhooks/ad-lead-without-click.service";
import { parseMetaCloudV1Webhook } from "../../src/inbound-webhooks/providers/meta-cloud/meta-cloud-v1.parser";
import { ProviderConversionPaidLeadResolver } from "../../src/conversion-rules/provider-conversion-paid-lead-resolver.service";

const AD_ID = "120250447343340056";
const ACTIVATED = new Date("2026-12-01T00:00:00Z");
const RECEIVED = new Date("2026-12-18T12:00:00Z");

function payload(referral: Record<string, unknown> | null) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1027592893372156",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "551132630883",
                phone_number_id: "1255764307625415",
              },
              contacts: [
                { profile: { name: "Cliente Europa" }, wa_id: "351912345678" },
              ],
              messages: [
                {
                  ...(referral ? { referral } : {}),
                  from: "351912345678",
                  id: "wamid.eu-1",
                  timestamp: "1797595000",
                  text: { body: "Olá" },
                  type: "text",
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

const euReferral = {
  source_url: "https://fb.me/eu",
  source_id: AD_ID,
  source_type: "ad",
  body: "Anúncio",
  headline: "INSS no exterior",
};

function eventRow(
  parsed: ReturnType<typeof parseMetaCloudV1Webhook>["events"][number],
  overrides: Partial<{ connectionStatus: string; channelStatus: string }> = {},
) {
  return {
    id: "evt-1",
    workspaceId: "ws-1",
    provider: "meta_cloud",
    adId: parsed.adId,
    dedupeKey: parsed.dedupeKey,
    occurredAt: parsed.occurredAt,
    connection: {
      provider: "meta_cloud",
      status: overrides.connectionStatus ?? "production",
      removedAt: null,
      productionActivatedAt: ACTIVATED,
      metaAppSecretEncrypted: "segredo-cifrado",
      parserRelease: { status: "certified", provider: "meta_cloud", version: "v1" },
    },
    channel: {
      workspaceId: "ws-1",
      status: overrides.channelStatus ?? "active",
      productionActivatedAt: ACTIVATED,
      whatsappInstanceId: null,
    },
  };
}

function harness(input: {
  result: ReturnType<typeof parseMetaCloudV1Webhook>;
  rows: unknown[];
  existingLead?: boolean;
  createConflict?: boolean;
  env?: Record<string, string>;
}) {
  const upserts: Array<Record<string, unknown>> = [];
  const findMany = vi.fn(async () => input.rows);
  const prisma = {
    inboundWebhookEvent: { findMany },
    lead: {
      findUnique: vi.fn(async () => (input.existingLead ? { id: "lead-0" } : null)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (input.createConflict) {
          throw new Prisma.PrismaClientKnownRequestError("unique", {
            code: "P2002",
            clientVersion: "test",
          });
        }
        upserts.push(data);
        return { id: "lead-1" };
      }),
    },
    metaAd: {
      findFirst: vi.fn(async () => ({ campaignId: "camp-1", adSetId: "set-1" })),
    },
    conversionEventLog: {
      create: vi.fn(() => {
        throw new Error("nunca deve registrar conversão");
      }),
    },
  };
  const service = new AdLeadWithoutClickService(
    prisma as never,
    (input.env ?? {}) as never,
  );
  const run = () =>
    service.recordDelivery(
      {
        id: "del-1",
        workspaceId: "ws-1",
        connectionId: "conn-1",
        firstReceivedAt: RECEIVED,
      },
      input.result,
    );
  return { run, upserts, findMany, prisma };
}

describe("AdLeadWithoutClickService (lead de anúncio sem ctwa_clid)", () => {
  it("o parser continua descartando a mensagem para a Meta", () => {
    const result = parseMetaCloudV1Webhook(payload(euReferral));
    expect(result.events[0]).toMatchObject({
      adId: AD_ID,
      ctwaClid: null,
      hasCtwa: false,
      classification: "ignored_no_ctwa",
      classificationReason: "ctwa_missing",
    });
  });

  it("cria o lead com anúncio, conjunto e campanha, sem ctwaClid", async () => {
    const result = parseMetaCloudV1Webhook(payload(euReferral));
    const h = harness({ result, rows: [eventRow(result.events[0]!)] });

    await expect(h.run()).resolves.toEqual({
      candidates: 1,
      created: 1,
      existing: 0,
      skipped: 0,
    });
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0]).toMatchObject({
      workspaceId: "ws-1",
      phoneDisplay: "+351912345678",
      name: "Cliente Europa",
      ctwaClid: null,
      source: "meta_cloud",
      adId: AD_ID,
      campaignId: "camp-1",
      adSetId: "set-1",
    });
    expect(h.prisma.conversionEventLog.create).not.toHaveBeenCalled();
  });

  it("não mexe num lead que já existe", async () => {
    const result = parseMetaCloudV1Webhook(payload(euReferral));
    const h = harness({
      result,
      rows: [eventRow(result.events[0]!)],
      existingLead: true,
    });

    await expect(h.run()).resolves.toMatchObject({ created: 0, existing: 1 });
    expect(h.upserts).toHaveLength(0);
  });

  it("se o caminho normal criou o lead ao mesmo tempo, o dele fica", async () => {
    const result = parseMetaCloudV1Webhook(payload(euReferral));
    const h = harness({
      result,
      rows: [eventRow(result.events[0]!)],
      createConflict: true,
    });

    await expect(h.run()).resolves.toMatchObject({ created: 0, existing: 1 });
  });

  it("formata telefone do Brasil como o painel", () => {
    expect(formatPhoneDisplay("5511943939888")).toBe("+55 11 94393-9888");
  });

  it("ignora mensagem sem anúncio", async () => {
    const result = parseMetaCloudV1Webhook(payload(null));
    const h = harness({ result, rows: [] });

    await expect(h.run()).resolves.toMatchObject({ candidates: 0, created: 0 });
    expect(h.findMany).not.toHaveBeenCalled();
  });

  it("deixa a mensagem com ctwa_clid para o caminho normal", async () => {
    const result = parseMetaCloudV1Webhook(
      payload({ ...euReferral, ctwa_clid: "AfhSuO26CqPSb4E" }),
    );
    const h = harness({ result, rows: [] });

    await expect(h.run()).resolves.toMatchObject({ candidates: 0, created: 0 });
    expect(h.findMany).not.toHaveBeenCalled();
  });

  it("não cria lead quando a conexão não está em produção", async () => {
    const result = parseMetaCloudV1Webhook(payload(euReferral));
    const h = harness({
      result,
      rows: [eventRow(result.events[0]!, { connectionStatus: "observation" })],
    });

    await expect(h.run()).resolves.toMatchObject({ created: 0, skipped: 1 });
    expect(h.upserts).toHaveLength(0);
  });

  it("não faz nada com a produção desligada no servidor", async () => {
    const result = parseMetaCloudV1Webhook(payload(euReferral));
    const h = harness({
      result,
      rows: [eventRow(result.events[0]!)],
      env: { INBOUND_WEBHOOK_PRODUCTION_ENABLED: "false" },
    });

    await expect(h.run()).resolves.toMatchObject({ candidates: 0, created: 0 });
    expect(h.findMany).not.toHaveBeenCalled();
  });
});

describe("Compra de lead sem ctwa_clid", () => {
  it("o resolvedor de lead pago não libera envio à Meta", async () => {
    const prisma = {
      lead: {
        findMany: vi.fn(async () => [
          {
            id: "lead-1",
            phoneHash: "hash",
            campaignId: "camp-1",
            adSetId: "set-1",
            adId: AD_ID,
            ctwaClid: null,
          },
        ]),
      },
    };
    const resolver = new ProviderConversionPaidLeadResolver(prisma as never);

    await expect(
      resolver.resolve({
        workspaceId: "ws-1",
        phone: "351912345678",
        connectionId: "conn-webhook",
      }),
    ).resolves.toMatchObject({
      status: "not_found",
      reasonCode: "paid_attribution_missing",
    });
  });
});
