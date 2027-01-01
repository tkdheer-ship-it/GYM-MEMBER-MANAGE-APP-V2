import { sendWhatsAppTemplate } from './metaWhatsAppProvider';
import type { MetaProviderResult, WhatsAppProviderFn, WhatsAppTemplateSendInput } from './types';
import { isWhatsAppSharedProviderEnabled } from './liveSendGate';

export type GymWhatsAppProviderResolver = (gymId: string) => WhatsAppProviderFn | undefined;

const noProvider: MetaProviderResult = {
  ok: false,
  provider: 'meta',
  failureReason: 'No explicitly configured WhatsApp provider is available for this gym',
  retryable: false,
  outcome: 'rejected',
};

/** Build a tenant-scoped provider; unresolved gyms fail closed without a fallback. */
export function createGymScopedWhatsAppProvider(
  resolveProvider: GymWhatsAppProviderResolver
): WhatsAppProviderFn {
  return async (input: WhatsAppTemplateSendInput): Promise<MetaProviderResult> => {
    const gymId = input.gymId?.trim();
    if (!gymId) return noProvider;
    const provider = resolveProvider(gymId);
    if (!provider) return noProvider;
    return provider(input);
  };
}

/**
 * The repository has no per-gym credential store. A global provider is used
 * only when the operator explicitly declares that the shared sender is
 * approved for all tenants. Otherwise tenant resolution fails closed.
 */
export const sendWhatsAppForGym = createGymScopedWhatsAppProvider((gymId) => {
  if (!gymId) return undefined;
  return isWhatsAppSharedProviderEnabled()
    ? sendWhatsAppTemplate
    : undefined;
});
