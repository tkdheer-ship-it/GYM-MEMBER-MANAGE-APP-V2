import crypto from 'crypto';

/**
 * Verifies the Meta Webhook setup challenge (HTTP GET).
 *
 * When configuring a webhook in the Meta App Dashboard, Meta sends a GET request:
 * - hub.mode="subscribe"
 * - hub.verify_token="<configured_token>"
 * - hub.challenge="<random_challenge_string>"
 *
 * Validates that mode is "subscribe", verifyToken matches the configured
 * WHATSAPP_WEBHOOK_VERIFY_TOKEN env variable, and challenge is present.
 *
 * Returns the challenge string on success, or null on failure.
 * Never throws and never logs secret values.
 */
export function verifyMetaWebhookChallenge(
  mode: string | undefined,
  verifyToken: string | undefined,
  challenge: string | undefined
): string | null {
  if (!mode || !verifyToken || !challenge) {
    return null;
  }

  if (mode !== 'subscribe') {
    return null;
  }

  const configuredToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim().replace(/^<|>$/g, '');
  if (!configuredToken) {
    return null;
  }

  const incomingToken = verifyToken.trim();
  if (!incomingToken) {
    return null;
  }

  // Use timingSafeEqual to compare verify tokens securely if lengths match
  const incomingBuffer = Buffer.from(incomingToken, 'utf8');
  const configuredBuffer = Buffer.from(configuredToken, 'utf8');

  if (incomingBuffer.length !== configuredBuffer.length) {
    return null;
  }

  try {
    const matches = crypto.timingSafeEqual(incomingBuffer, configuredBuffer);
    return matches ? challenge : null;
  } catch {
    return null;
  }
}

/**
 * Verifies the HMAC-SHA256 signature of incoming Meta webhook payloads (HTTP POST).
 *
 * CRITICAL REQUIREMENT:
 * The signature must be computed against the EXACT RAW HTTP request body Buffer or string as received on the wire.
 * Do NOT reconstruct the body with JSON.stringify(req.body) because property reordering, spacing differences,
 * or unicode escaping variations will alter the hash and cause valid signatures to be rejected.
 *
 * Signature Header Format:
 * x-hub-signature-256: sha256=<64_hex_chars>
 *
 * Safely returns false without throwing for:
 * - Missing WHATSAPP_APP_SECRET
 * - Missing signature header
 * - Wrong signature prefix (must start with 'sha256=')
 * - Invalid hex characters or malformed length
 * - Cryptographic mismatch
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined
): boolean {
  if (!rawBody || !signatureHeader) {
    return false;
  }

  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim().replace(/^<|>$/g, '');
  if (!appSecret) {
    return false;
  }

  const trimmedHeader = signatureHeader.trim();
  const prefix = 'sha256=';
  if (!trimmedHeader.startsWith(prefix)) {
    return false;
  }

  const incomingHex = trimmedHeader.slice(prefix.length);
  // SHA-256 produces exactly 64 hex characters (32 bytes)
  if (!/^[0-9a-fA-F]{64}$/.test(incomingHex)) {
    return false;
  }

  try {
    const hmac = crypto.createHmac('sha256', appSecret);
    hmac.update(rawBody);
    const expectedHex = hmac.digest('hex');

    const expectedBuffer = Buffer.from(expectedHex, 'utf8');
    const incomingBuffer = Buffer.from(incomingHex, 'utf8');

    if (expectedBuffer.length !== incomingBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuffer, incomingBuffer);
  } catch {
    return false;
  }
}

export interface MetaWhatsAppStatusEvent {
  providerMessageId: string;
  providerStatus: string;
  messageStatus: 'SENT' | 'DELIVERED' | 'FAILED' | null;
  timestamp: Date | null;
  failureReason?: string;
}

/**
 * Parses Meta WhatsApp Cloud API status webhook payloads safely.
 *
 * Traverses:
 * entry[] -> changes[] -> value -> statuses[]
 *
 * Rules:
 * - Must never throw for any malformed, null, or unknown input.
 * - Extracts providerMessageId from status.id (skips if missing/empty).
 * - Maps providerStatus (lowercase):
 *     "sent"      -> "SENT"
 *     "delivered" -> "DELIVERED"
 *     "read"      -> "DELIVERED" (providerStatus remains "read")
 *     "failed"    -> "FAILED"
 *     other       -> null
 * - Converts Unix seconds timestamp to Date (null if missing/invalid).
 * - Sanitizes failureReason for failed delivery events without leaking payload/secrets.
 * - Preserves event order and does NOT deduplicate.
 */
export function parseMetaWhatsAppStatusWebhook(
  payload: unknown
): MetaWhatsAppStatusEvent[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }

  const events: MetaWhatsAppStatusEvent[] = [];

  try {
    const raw = payload as Record<string, any>;
    const entries = raw.entry;
    if (!Array.isArray(entries)) {
      return [];
    }

    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const changes = entry.changes;
      if (!Array.isArray(changes)) continue;

      for (const change of changes) {
        if (!change || typeof change !== 'object') continue;
        const value = change.value;
        if (!value || typeof value !== 'object') continue;

        const statuses = value.statuses;
        if (!Array.isArray(statuses)) continue;

        for (const item of statuses) {
          if (!item || typeof item !== 'object') continue;

          // 1. Provider Message ID
          const rawId = item.id;
          if (typeof rawId !== 'string') continue;
          const providerMessageId = rawId.trim();
          if (!providerMessageId) continue;

          // 2. Provider Status
          const rawStatus = item.status;
          if (typeof rawStatus !== 'string') continue;
          const providerStatus = rawStatus.trim().toLowerCase();
          if (!providerStatus) continue;

          // 3. Message Status Mapping
          let messageStatus: 'SENT' | 'DELIVERED' | 'FAILED' | null = null;
          if (providerStatus === 'sent') {
            messageStatus = 'SENT';
          } else if (providerStatus === 'delivered' || providerStatus === 'read') {
            messageStatus = 'DELIVERED';
          } else if (providerStatus === 'failed') {
            messageStatus = 'FAILED';
          } else {
            messageStatus = null;
          }

          // 4. Timestamp conversion (Unix seconds)
          let timestamp: Date | null = null;
          if (item.timestamp !== undefined && item.timestamp !== null) {
            const tsStr = String(item.timestamp).trim();
            if (/^\d+$/.test(tsStr)) {
              const seconds = Number(tsStr);
              if (!isNaN(seconds) && seconds > 0) {
                const d = new Date(seconds * 1000);
                if (!isNaN(d.getTime())) {
                  timestamp = d;
                }
              }
            }
          }

          // 5. Failure Reason sanitization
          let failureReason: string | undefined = undefined;
          if (providerStatus === 'failed' || messageStatus === 'FAILED') {
            let reasonText = 'WhatsApp delivery failed';
            if (Array.isArray(item.errors) && item.errors.length > 0) {
              const err0 = item.errors[0];
              if (err0 && typeof err0 === 'object') {
                const desc = typeof err0.title === 'string' && err0.title.trim()
                  ? err0.title.trim()
                  : typeof err0.message === 'string' && err0.message.trim()
                  ? err0.message.trim()
                  : null;
                const code = typeof err0.code === 'number' || typeof err0.code === 'string'
                  ? String(err0.code)
                  : null;

                if (desc && code) {
                  reasonText = `Meta error ${code}: ${desc}`;
                } else if (desc) {
                  reasonText = `Meta error: ${desc}`;
                } else if (code) {
                  reasonText = `Meta error code ${code}`;
                }
              }
            }
            // Sanitize any potential token/header leaks
            failureReason = reasonText.replace(/bearer\s+[a-zA-Z0-9._-]+/gi, '[REDACTED]').slice(0, 255);
          }

          events.push({
            providerMessageId,
            providerStatus,
            messageStatus,
            timestamp,
            ...(failureReason !== undefined ? { failureReason } : {}),
          });
        }
      }
    }
  } catch {
    return [];
  }

  return events;
}
