import { Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma, type InboundWebhookProvider } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { RUNTIME_ENV, type RuntimeEnv } from "../common/runtime/runtime.module";
import {
  hashPhoneIdentity,
  normalizePhoneIdentity,
} from "../common/phone/phone-identity";
import { parseInboundWebhooksConfig } from "../config/deployment-config";
import {
  inboundParserProductionEligible,
  metaCloudSigningConfigured,
} from "./inbound-webhook-parser-eligibility";
import type { InboundWebhookParserResult } from "./providers/inbound-webhook-parser";

/**
 * Personalização SIGNA (fork): lead de anúncio sem ctwa_clid.
 *
 * A Meta não envia o ctwa_clid de quem está na União Europeia: a mensagem
 * chega com o ID do anúncio (referral.source_id) e sem o clique. O parser
 * continua classificando como `ignored_no_ctwa` / `ctwa_missing` e nada disso
 * entra no caminho de produção (que exige o clique para mandar à Meta).
 *
 * Aqui só se cria o Lead no painel, com anúncio, conjunto e campanha de
 * origem, para os relatórios mostrarem de onde ele veio:
 * - nunca cria ConversionEventLog nem chama a fila de envio;
 * - o lead fica sem ctwaClid, então o ProviderConversionPaidLeadResolver o
 *   trata como `paid_attribution_missing` e nenhuma regra (Compra, Lead
 *   qualificado...) o envia à Meta;
 * - se o contato já é lead, nada muda (não sobrescreve a atribuição);
 * - mesmas portas do caminho de produção: conexão e número em produção e a
 *   entrega recebida depois da ativação.
 * Se ele clicar depois num anúncio com ctwa_clid, o caminho normal atualiza o
 * lead e envia o LeadSubmitted, porque aqui nenhum envio foi registrado.
 */
export const AD_LEAD_WITHOUT_CLICK_PROVIDERS: InboundWebhookProvider[] = [
  "meta_cloud",
  "gupshup",
];

/** Mesmo formato do LeadsService.formatPhone (lá é privado). */
export function formatPhoneDisplay(normalized: string): string {
  if (!normalized.startsWith("55") || normalized.length < 12) {
    return `+${normalized}`;
  }
  const subscriber = normalized.slice(4);
  return `+55 ${normalized.slice(2, 4)} ${subscriber.slice(0, -4)}-${subscriber.slice(-4)}`;
}

export type AdLeadWithoutClickResult = {
  candidates: number;
  created: number;
  existing: number;
  skipped: number;
};

@Injectable()
export class AdLeadWithoutClickService {
  private readonly logger = new Logger(AdLeadWithoutClickService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RUNTIME_ENV) private readonly env: RuntimeEnv,
  ) {}

  async recordDelivery(
    delivery: {
      id: string;
      workspaceId: string;
      connectionId: string;
      firstReceivedAt: Date;
    },
    result: InboundWebhookParserResult,
  ): Promise<AdLeadWithoutClickResult> {
    const outcome: AdLeadWithoutClickResult = {
      candidates: 0,
      created: 0,
      existing: 0,
      skipped: 0,
    };
    const config = parseInboundWebhooksConfig(this.env);
    if (!config.enabled || !config.productionEnabled) return outcome;

    const parsedByDedupeKey = new Map(
      result.events
        .filter((event) => !event.hasCtwa && !event.ctwaClid && event.adId)
        .map((event) => [event.dedupeKey, event]),
    );
    if (parsedByDedupeKey.size === 0) return outcome;

    const events = await this.prisma.inboundWebhookEvent.findMany({
      where: {
        workspaceId: delivery.workspaceId,
        connectionId: delivery.connectionId,
        deliveryId: delivery.id,
        provider: { in: AD_LEAD_WITHOUT_CLICK_PROVIDERS },
        classification: "ignored_no_ctwa",
        hasCtwa: false,
        adId: { not: null },
        dedupeKey: { in: [...parsedByDedupeKey.keys()] },
      },
      select: {
        id: true,
        workspaceId: true,
        provider: true,
        adId: true,
        dedupeKey: true,
        occurredAt: true,
        connection: {
          select: {
            provider: true,
            status: true,
            removedAt: true,
            productionActivatedAt: true,
            metaAppSecretEncrypted: true,
            parserRelease: {
              select: { status: true, provider: true, version: true },
            },
          },
        },
        channel: {
          select: {
            workspaceId: true,
            status: true,
            productionActivatedAt: true,
            whatsappInstanceId: true,
          },
        },
      },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });

    for (const event of events) {
      outcome.candidates += 1;
      const parsed = parsedByDedupeKey.get(event.dedupeKey);
      const adId = event.adId?.trim() || null;
      const phone = normalizePhoneIdentity(parsed?.contact.phoneNumber);
      const phoneHash = hashPhoneIdentity(parsed?.contact.phoneNumber);

      if (
        !parsed ||
        !adId ||
        parsed.adId?.trim() !== adId ||
        !phone ||
        !phoneHash ||
        event.channel.workspaceId !== event.workspaceId ||
        !this.productionActive(event, delivery.firstReceivedAt)
      ) {
        outcome.skipped += 1;
        continue;
      }

      const existing = await this.prisma.lead.findUnique({
        where: {
          workspaceId_phoneHash: { workspaceId: event.workspaceId, phoneHash },
        },
        select: { id: true },
      });
      if (existing) {
        outcome.existing += 1;
        continue;
      }

      const ad = await this.prisma.metaAd.findFirst({
        where: { workspaceId: event.workspaceId, adId },
        select: { campaignId: true, adSetId: true },
      });

      try {
        // Só cria (nunca atualiza): se o caminho normal criar o lead ao mesmo
        // tempo, a chave única (workspace + telefone) recusa este e o dele fica.
        await this.prisma.lead.create({
          data: {
            workspaceId: event.workspaceId,
            whatsappInstanceId: event.channel.whatsappInstanceId ?? null,
            name: parsed.contact.name ?? null,
            phoneDisplay: formatPhoneDisplay(phone),
            phoneHash,
            status: "active",
            source: event.provider,
            labels: [],
            campaignId: ad?.campaignId ?? null,
            adSetId: ad?.adSetId ?? null,
            adId,
            // Sem ctwaClid de propósito: é o que impede qualquer envio à Meta.
            ctwaClid: null,
            ctwaSourceUrl: parsed.ad?.sourceUrl ?? null,
            ctwaThumbnailUrl: parsed.ad?.thumbnailUrl ?? null,
            firstMessageAt: event.occurredAt,
            lastMessageAt: event.occurredAt,
          },
          select: { id: true },
        });
        outcome.created += 1;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          outcome.existing += 1;
          continue;
        }
        throw error;
      }
    }

    if (outcome.created > 0) {
      this.logger.log(
        `Ad leads without ctwa_clid recorded for delivery ${delivery.id}: ${outcome.created}`,
      );
    }
    return outcome;
  }

  private productionActive(
    event: {
      connection: {
        provider: string;
        status: string;
        removedAt: Date | null;
        productionActivatedAt: Date | null;
        metaAppSecretEncrypted: string | null;
        parserRelease: { status: string; provider: string; version: string };
      };
      channel: { status: string; productionActivatedAt: Date | null };
    },
    firstReceivedAt: Date,
  ): boolean {
    const connectionActivatedAt = event.connection.productionActivatedAt;
    const channelActivatedAt = event.channel.productionActivatedAt;

    return Boolean(
      event.connection.status === "production" &&
        event.connection.removedAt === null &&
        event.connection.parserRelease.provider === event.connection.provider &&
        inboundParserProductionEligible(event.connection.parserRelease) &&
        metaCloudSigningConfigured(event.connection, this.env) &&
        event.channel.status === "active" &&
        connectionActivatedAt &&
        channelActivatedAt &&
        firstReceivedAt >= connectionActivatedAt &&
        firstReceivedAt >= channelActivatedAt,
    );
  }
}
