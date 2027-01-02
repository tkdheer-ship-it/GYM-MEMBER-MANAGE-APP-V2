import type { WhatsAppProviderTransport, WhatsAppTemplateSendInput } from './types';
import { sendWhatsAppForGym } from './gymWhatsAppProvider';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from './liveSendGate';

declare const __GYM3_PRODUCTION_BUILD__: boolean;

export const productionProviderTransport: WhatsAppProviderTransport = Object.freeze({
  kind: 'production-meta',
  send: (input: WhatsAppTemplateSendInput) => sendWhatsAppForGym(input),
});

const registeredTestTransports = new WeakSet<object>();

function isProductionRuntime(): boolean {
  return (typeof __GYM3_PRODUCTION_BUILD__ !== 'undefined' && __GYM3_PRODUCTION_BUILD__) ||
    process.env.NODE_ENV === 'production';
}

/** Test composition registers only its canned transport. Production refuses registration. */
export function registerCannedTestTransport<T extends WhatsAppProviderTransport>(transport: T): T {
  if (isProductionRuntime() || transport.kind !== 'test-canned') {
    throw new Error('Test provider transports are unavailable in production runtime.');
  }
  registeredTestTransports.add(transport);
  return transport;
}

export function isRegisteredCannedTestTransport(transport: WhatsAppProviderTransport): boolean {
  return !isProductionRuntime() && transport.kind === 'test-canned' && registeredTestTransports.has(transport);
}

export function isProviderTransportPermitted(transport: WhatsAppProviderTransport): boolean {
  if (transport === productionProviderTransport) {
    return isWhatsAppLiveSendEnabled() && isWhatsAppSharedProviderEnabled();
  }
  return isRegisteredCannedTestTransport(transport);
}

export function productionRuntimeRejects(transport: WhatsAppProviderTransport): boolean {
  return isProductionRuntime() && transport !== productionProviderTransport;
}
