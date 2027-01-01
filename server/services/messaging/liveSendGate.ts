/** Real WhatsApp sends require an explicit opt-in; missing or other values fail closed. */
export function isWhatsAppLiveSendEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env.WHATSAPP_LIVE_SEND_ENABLED?.trim() === 'true';
}

/** Shared Meta sender use is a separate explicit opt-in and defaults closed. */
export function isWhatsAppSharedProviderEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.WHATSAPP_SHARED_PROVIDER_ENABLED?.trim() === 'true';
}
