import { normalizeIndianMobile, toProviderPhoneDigits } from '../../utils/phone';
import {
  WhatsAppTemplateSendInput,
  MetaTemplatePayload,
  MetaProviderResult,
} from './types';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from './liveSendGate';

/**
 * Validates the template send input and constructs a Meta WhatsApp Cloud API template payload.
 *
 * Rules:
 * - Phone number must be a valid Indian mobile normalized to provider digits (without '+').
 * - templateName must be a non-empty string.
 * - languageCode must be a non-empty string.
 * - bodyParameters must be an array of strings.
 *
 * Returns null if input is invalid or cannot be normalized.
 * DOES NOT perform any network requests or read secrets.
 */
export function buildMetaTemplatePayload(
  input: WhatsAppTemplateSendInput
): MetaTemplatePayload | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  // 1. Phone number validation & normalization
  const phoneDigits = toProviderPhoneDigits(input.to);
  if (!phoneDigits) {
    return null;
  }

  // 2. Template name validation
  if (
    typeof input.templateName !== 'string' ||
    input.templateName.trim().length === 0
  ) {
    return null;
  }

  // 3. Language code validation
  if (
    typeof input.languageCode !== 'string' ||
    input.languageCode.trim().length === 0
  ) {
    return null;
  }

  // 4. Body parameters validation
  if (!Array.isArray(input.bodyParameters)) {
    return null;
  }

  for (const param of input.bodyParameters) {
    if (typeof param !== 'string') {
      return null;
    }
  }

  const payload: MetaTemplatePayload = {
    messaging_product: 'whatsapp',
    to: phoneDigits,
    type: 'template',
    template: {
      name: input.templateName.trim(),
      language: {
        code: input.languageCode.trim(),
      },
      ...(input.bodyParameters.length > 0
        ? {
            components: [
              {
                type: 'body',
                parameters: input.bodyParameters.map((param) => ({
                  type: 'text',
                  text: param,
                })),
              },
            ],
          }
        : {}),
    },
  };

  return payload;
}

/**
 * Validates template input and returns either the built payload or a standardized failure result.
 */
export function validateMetaTemplateSendInput(
  input: WhatsAppTemplateSendInput
): { ok: true; payload: MetaTemplatePayload } | { ok: false; result: MetaProviderResult } {
  if (!input || typeof input !== 'object') {
    return {
      ok: false,
      result: {
        ok: false,
        provider: 'meta',
        failureReason: 'Invalid input: input must be an object',
        retryable: false,
      },
    };
  }

  if (!normalizeIndianMobile(input.to)) {
    return {
      ok: false,
      result: {
        ok: false,
        provider: 'meta',
        failureReason: 'Invalid recipient phone number: not a valid Indian mobile',
        retryable: false,
      },
    };
  }

  if (
    typeof input.templateName !== 'string' ||
    input.templateName.trim().length === 0
  ) {
    return {
      ok: false,
      result: {
        ok: false,
        provider: 'meta',
        failureReason: 'Template name is required and cannot be empty',
        retryable: false,
      },
    };
  }

  if (
    typeof input.languageCode !== 'string' ||
    input.languageCode.trim().length === 0
  ) {
    return {
      ok: false,
      result: {
        ok: false,
        provider: 'meta',
        failureReason: 'Language code is required and cannot be empty',
        retryable: false,
      },
    };
  }

  if (!Array.isArray(input.bodyParameters)) {
    return {
      ok: false,
      result: {
        ok: false,
        provider: 'meta',
        failureReason: 'Body parameters must be an array',
        retryable: false,
      },
    };
  }

  for (const param of input.bodyParameters) {
    if (typeof param !== 'string') {
      return {
        ok: false,
        result: {
          ok: false,
          provider: 'meta',
          failureReason: 'Every body parameter must be a string',
          retryable: false,
        },
      };
    }
  }

  const payload = buildMetaTemplatePayload(input);
  if (!payload) {
    return {
      ok: false,
      result: {
        ok: false,
        provider: 'meta',
        failureReason: 'Failed to construct payload',
        retryable: false,
      },
    };
  }

  return { ok: true, payload };
}

/**
 * Returns true only when all required Meta WhatsApp Cloud API credentials are configured.
 * Does not expose any credential values.
 */
export function isMetaWhatsAppConfigured(): boolean {
  const token = process.env.WHATSAPP_CLOUD_API_TOKEN?.trim().replace(/^<|>$/g, '');
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim().replace(/^<|>$/g, '');
  return Boolean(token && phoneId);
}

/**
 * Sends a pre-approved WhatsApp template via the Meta WhatsApp Cloud API.
 *
 * Safety & Resilience:
 * - Validates input before making any network request.
 * - Handles missing environment configuration gracefully without throwing.
 * - Enforces a 10-second timeout via AbortController.
 * - Categorizes errors (429/5xx = retryable, 4xx = non-retryable).
 * - Sanitizes error outputs to ensure secrets are never leaked.
 * - Never fabricates IDs or marks status as "delivered" (accepted != delivered).
 */
export async function sendWhatsAppTemplate(
  input: WhatsAppTemplateSendInput
): Promise<MetaProviderResult> {
  if (!input?.gymId?.trim() || !isWhatsAppSharedProviderEnabled()) {
    return {
      ok: false,
      provider: 'meta',
      failureReason: 'No explicitly configured shared WhatsApp provider is available for this gym',
      retryable: false,
      outcome: 'rejected',
    };
  }
  if (!isWhatsAppLiveSendEnabled()) {
    return {
      ok: false,
      provider: 'meta',
      failureReason: 'WhatsApp live sending is disabled',
      retryable: false,
    };
  }

  // 1. Validate input
  const payload = buildMetaTemplatePayload(input);
  if (!payload) {
    return {
      ok: false,
      provider: 'meta',
      failureReason: 'Invalid WhatsApp template input',
      retryable: false,
    };
  }

  // 2. Validate configuration
  if (!isMetaWhatsAppConfigured()) {
    return {
      ok: false,
      provider: 'meta',
      failureReason: 'Meta WhatsApp provider is not configured',
      retryable: false,
    };
  }

  const token = process.env.WHATSAPP_CLOUD_API_TOKEN!.trim().replace(/^<|>$/g, '');
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim().replace(/^<|>$/g, '');
  const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION?.trim().replace(/^<|>$/g, '') || 'v20.0';
  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

  // 3. AbortController with 10s timeout
  const controller = new AbortController();
  const timeoutMs = 10000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let data: any = null;
    try {
      data = await res.json();
    } catch {
      return {
        ok: false,
        provider: 'meta',
        failureReason: `Meta API returned unparseable response (HTTP ${res.status})`,
        retryable: false,
        outcome: res.status >= 400 && res.status < 500 ? 'rejected' : 'unknown',
      };
    }

    // 4. Success handling
    if (res.ok) {
      const messageId = data?.messages?.[0]?.id;
      if (typeof messageId === 'string' && messageId.trim().length > 0) {
        return {
          ok: true,
          provider: 'meta',
          providerMessageId: messageId.trim(),
          providerStatus: 'accepted',
        };
      }
      return {
        ok: false,
        provider: 'meta',
        failureReason: 'Meta response missing message ID',
        retryable: false,
        outcome: 'unknown',
      };
    }

    // 5. Error status classification
    // Explicit 4xx responses are known rejections. Server failures can be
    // ambiguous because the provider may have accepted before failing.
    const rejected = res.status >= 400 && res.status < 500;
    const retryable = rejected && (res.status === 429);

    // Sanitize any potential message text to never leak tokens
    const rawError = data?.error?.message;
    const safeError = typeof rawError === 'string'
      ? rawError.replace(/bearer\s+[a-zA-Z0-9._-]+/gi, '[REDACTED]')
      : null;

    const failureReason = safeError
      ? `Meta API error (HTTP ${res.status}): ${safeError}`
      : `Meta API error (HTTP ${res.status})`;

    return {
      ok: false,
      provider: 'meta',
      failureReason,
      retryable,
      outcome: rejected ? 'rejected' : 'unknown',
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return {
        ok: false,
        provider: 'meta',
        failureReason: 'Meta request timed out',
        retryable: false,
        outcome: 'unknown',
      };
    }

    return {
      ok: false,
      provider: 'meta',
      failureReason: 'Meta network request failed',
      retryable: false,
      outcome: 'unknown',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

