import type { MetaProviderResult, WhatsAppProviderTransport, WhatsAppTemplateSendInput } from '../../server/services/messaging/types';
import { registerCannedTestTransport } from '../../server/services/messaging/providerTransport';

/** Canned, deterministic results only. This transport has no callback or network dependency. */
export class CannedMockProviderTransport implements WhatsAppProviderTransport {
  readonly kind = 'test-canned' as const;
  readonly calls: WhatsAppTemplateSendInput[] = [];
  private readonly outcomes: MetaProviderResult[];

  constructor(outcomes: MetaProviderResult[]) {
    this.outcomes = outcomes.map(outcome => ({ ...outcome }));
  }

  async send(input: WhatsAppTemplateSendInput): Promise<MetaProviderResult> {
    this.calls.push({ ...input, bodyParameters: [...input.bodyParameters] });
    const outcome = this.outcomes.shift();
    if (!outcome) {
      return { ok: false, provider: 'meta', retryable: false, outcome: 'rejected',
        failureReason: 'Canned test provider has no configured result.' };
    }
    return { ...outcome };
  }
}

export function createCannedMockProvider(...outcomes: MetaProviderResult[]): CannedMockProviderTransport {
  return registerCannedTestTransport(new CannedMockProviderTransport(outcomes));
}
