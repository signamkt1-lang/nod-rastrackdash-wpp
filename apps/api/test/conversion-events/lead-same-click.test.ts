import { describe, expect, it } from "vitest";
import {
  LEAD_CONVERTED_BY_ANOTHER_SOURCE,
  LEAD_CONVERTED_ON_ANOTHER_NUMBER,
  LEAD_CONVERTED_SAME_CLICK,
  pickPriorLeadLifetimeConversion,
  type CoveredLog,
} from "../../src/conversion-events/lead-lifetime-conversion-guard";

const DEST = "dest-1";
const CHANNEL = "chan-1";

function entryLog(overrides: Partial<CoveredLog> = {}): CoveredLog {
  return {
    id: "log-1",
    dedupeKey: "inbound-webhook:conn:msg-1",
    sourceTrigger: "inbound_webhook:meta_cloud",
    sourcePayload: { channelId: CHANNEL },
    metaConversionDestinationId: DEST,
    status: "sent",
    ctwaClid: "CLICK-A",
    ...overrides,
  };
}

const entry = (ctwaClid: string | null) => ({
  conversionDestinationId: DEST,
  channelId: CHANNEL,
  pipeline: "ctwa_entry" as const,
  ownDedupeKey: "inbound-webhook:conn:msg-2",
  ctwaClid,
});

describe("Lead uma vez por clique (personalização SIGNA)", () => {
  it("segunda mensagem do mesmo clique no mesmo número não envia outro Lead", () => {
    expect(
      pickPriorLeadLifetimeConversion([entryLog()], entry("CLICK-A")),
    ).toEqual({ conversionEventLogId: "log-1", reasonCode: LEAD_CONVERTED_SAME_CLICK });
  });

  it("clique novo em outro anúncio continua sendo enviado", () => {
    expect(
      pickPriorLeadLifetimeConversion([entryLog()], entry("CLICK-B")),
    ).toBeNull();
  });

  it("sem clique na entrada, comportamento antigo (não bloqueia)", () => {
    expect(pickPriorLeadLifetimeConversion([entryLog()], entry(null))).toBeNull();
  });

  it("o próprio registro (reenvio idempotente) nunca bloqueia", () => {
    expect(
      pickPriorLeadLifetimeConversion([entryLog()], {
        ...entry("CLICK-A"),
        ownDedupeKey: "inbound-webhook:conn:msg-1",
      }),
    ).toBeNull();
  });

  it("outro pixel não bloqueia", () => {
    expect(
      pickPriorLeadLifetimeConversion(
        [entryLog({ metaConversionDestinationId: "dest-2" })],
        entry("CLICK-A"),
      ),
    ).toBeNull();
  });

  it("outro número segue com o motivo de antes", () => {
    expect(
      pickPriorLeadLifetimeConversion(
        [entryLog({ sourcePayload: { channelId: "chan-2" } })],
        entry("CLICK-A"),
      ),
    ).toMatchObject({ reasonCode: LEAD_CONVERTED_ON_ANOTHER_NUMBER });
  });

  it("regra do provedor no mesmo número segue com o motivo de antes", () => {
    expect(
      pickPriorLeadLifetimeConversion(
        [entryLog({ sourceTrigger: "inbound_webhook:meta_cloud:phrase" })],
        entry("CLICK-A"),
      ),
    ).toMatchObject({ reasonCode: LEAD_CONVERTED_BY_ANOTHER_SOURCE });
  });

  it("regra do provedor não é afetada pelo clique", () => {
    expect(
      pickPriorLeadLifetimeConversion([entryLog({ sourceTrigger: "inbound_webhook:meta_cloud:phrase" })], {
        ...entry("CLICK-A"),
        pipeline: "provider_rule",
      }),
    ).toBeNull();
  });
});
