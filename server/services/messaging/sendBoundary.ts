import type { PrismaClient } from '@prisma/client';
import { authorizeWhatsAppRecipient } from './recipientAuthorization';
import {
  isProviderTransportPermitted,
  isRegisteredCannedTestTransport,
  productionProviderTransport,
  productionRuntimeRejects,
} from './providerTransport';
import type { MetaProviderResult, WhatsAppProviderTransport, WhatsAppTemplateSendInput } from './types';

export type ProviderBoundaryResult = MetaProviderResult & { providerInvoked: boolean };

const rejected = (failureReason: string): ProviderBoundaryResult => ({
  ok: false, provider: 'meta', failureReason, retryable: false, outcome: 'rejected', providerInvoked: false,
});

/** The only application boundary allowed to invoke a WhatsApp provider. */
export async function sendWhatsAppForEligibleMember(
  prisma: PrismaClient,
  input: WhatsAppTemplateSendInput & { memberId: string },
  transport: WhatsAppProviderTransport = productionProviderTransport,
): Promise<ProviderBoundaryResult> {
  if (productionRuntimeRejects(transport) ||
      (transport !== productionProviderTransport && !isRegisteredCannedTestTransport(transport))) {
    return rejected('Provider transport is not authorized for this runtime.');
  }
  if (transport === productionProviderTransport && !isProviderTransportPermitted(transport)) {
    return rejected('WhatsApp live sending or shared provider is disabled');
  }

  const authorization = await authorizeWhatsAppRecipient(prisma, input.gymId || '', input.memberId);
  if (authorization.authorized === false) return rejected(authorization.reason);

  try {
    const { memberId: _memberId, ...providerInput } = input;
    const result = await transport.send({ ...providerInput, gymId: authorization.gymId,
      to: authorization.normalizedPhone });
    if (result.ok && !result.providerMessageId?.trim()) {
      return { ok: false, provider: 'meta', failureReason: 'Provider accepted without a message ID; reconciliation is required', retryable: false, outcome: 'unknown', providerInvoked: true };
    }
    return { ...result, providerInvoked: true };
  } catch {
    return { ok: false, provider: 'meta', failureReason: 'Provider outcome is unknown; reconciliation is required', retryable: false, outcome: 'unknown', providerInvoked: true };
  }
}
