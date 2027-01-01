import type { PrismaClient } from '@prisma/client';
import type { Request, Response } from 'express';
import { composeProductionMessaging } from './productionComposition';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from './liveSendGate';

const PRIVILEGED_ROLES = new Set(['admin', 'owner', 'super_admin']);
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 5;
const MAX_RATE_LIMIT_KEYS = 10_000;
const requestWindows = new Map<string, { startedAt: number; count: number }>();

const TEMPLATE_DEFINITIONS = {
  hello_world: { languageCode: 'en_US', parameterCount: 0 },
  gym_membership_expiry_reminder: { languageCode: 'en', parameterCount: 3 },
} as const;

type ManualTemplateName = keyof typeof TEMPLATE_DEFINITIONS;

function consumeRateLimit(key: string, now: number): boolean {
  for (const [existingKey, window] of requestWindows) {
    if (now - window.startedAt >= RATE_WINDOW_MS) requestWindows.delete(existingKey);
  }
  const current = requestWindows.get(key);
  if (!current || now - current.startedAt >= RATE_WINDOW_MS) {
    // If an unusually high-cardinality burst fills the bounded map, fail
    // closed for new identities instead of evicting active protections.
    if (!current && requestWindows.size >= MAX_RATE_LIMIT_KEYS) return false;
    requestWindows.set(key, { startedAt: now, count: 1 });
    return true;
  }
  if (current.count >= RATE_LIMIT) return false;
  current.count++;
  return true;
}

/**
 * Manual test-send handler. Its conservative in-process rate limit is per user
 * and gym (5 requests per 15 minutes) and resets on process restart. Multi-
 * instance deployments need a shared rate-limit store for a global limit.
 */
export function createManualWhatsAppTestHandler(
  prisma: PrismaClient
) {
  return async (req: Request, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    if (!user.gymId) return res.status(403).json({ error: 'Gym membership is required' });
    if (!PRIVILEGED_ROLES.has(user.role)) {
      return res.status(403).json({ error: 'Gym administrator role is required' });
    }

    const rateKey = `${user.id}:${user.gymId}`;
    if (!consumeRateLimit(rateKey, Date.now())) {
      return res.status(429).json({ error: 'WhatsApp test-send rate limit reached' });
    }

    if (!isWhatsAppLiveSendEnabled() || !isWhatsAppSharedProviderEnabled()) {
      return res.status(503).json({ error: 'WhatsApp live sending is disabled' });
    }

    const parsed = validateManualTemplateRequest(req.body);
    if (!parsed) {
      return res.status(400).json({ error: 'Only memberId and an approved templateName are accepted' });
    }

    const { memberId, templateName } = parsed;
    const definition = TEMPLATE_DEFINITIONS[templateName];
    const member = await prisma.member.findFirst({
      where: { id: memberId, gymId: user.gymId },
      select: { id: true, name: true, expiry_date: true, archivedAt: true },
    });
    if (!member || member.archivedAt) {
      return res.status(404).json({ error: 'Active member not found in this gym' });
    }

    let bodyParameters: string[] = [];
    if (definition.parameterCount > 0) {
      const gym = await prisma.gym.findUnique({
        where: { id: user.gymId }, select: { name: true },
      });
      const parameters = gym ? buildManualTemplateParameters(templateName, member, gym) : null;
      if (!parameters) {
        return res.status(409).json({ error: 'Template data is unavailable' });
      }
      bodyParameters = parameters;
    }

    const result = await composeProductionMessaging(prisma).sendMemberTemplate({
      gymId: user.gymId,
      memberId: member.id,
      type: 'WhatsApp Test',
      templateName,
      languageCode: definition.languageCode,
      bodyParameters,
    });
    if (result.ok) {
      return res.json({ ok: true, messageId: result.messageId, status: result.status });
    }
    return res.status(400).json({
      ok: false,
      messageId: result.messageId,
      status: result.status || 'FAILED',
      failureReason: 'failureReason' in result ? result.failureReason : 'WhatsApp test send failed',
    });
  };
}

/** Pure allowlist parser shared by the production handler and safe unit tests. */
export function validateManualTemplateRequest(body: unknown): { memberId: string; templateName: ManualTemplateName } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const candidate = body as Record<string, unknown>;
  if (Object.keys(candidate).sort().join(',') !== 'memberId,templateName' ||
      typeof candidate.memberId !== 'string' || !candidate.memberId.trim() ||
      typeof candidate.templateName !== 'string' || !Object.hasOwn(TEMPLATE_DEFINITIONS, candidate.templateName)) return null;
  return { memberId: candidate.memberId.trim(), templateName: candidate.templateName as ManualTemplateName };
}

/** Keep server-derived template values deterministic and caller-independent. */
export function buildManualTemplateParameters(
  templateName: ManualTemplateName,
  member: { name: string; expiry_date: string | null },
  gym: { name: string },
): string[] | null {
  const definition = TEMPLATE_DEFINITIONS[templateName];
  if (definition.parameterCount === 0) return [];
  if (!member.expiry_date?.trim()) return null;
  return [member.name, gym.name, member.expiry_date];
}
