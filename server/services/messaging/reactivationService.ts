import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { toProviderPhoneDigits, normalizeIndianMobile } from '../../utils/phone';
import { sendWhatsAppTemplate } from './metaWhatsAppProvider';
import {
  WhatsAppTemplateSendInput,
  MetaProviderResult,
  WhatsAppProviderFn
} from './types';

export interface ReactivationStageDef {
  code: '7D' | '30D' | '60D' | '6M' | '12M' | '18M' | '24M' | '30M' | '36M';
  intentKeyPrefix: string;
  calculateDueDate: (expiryDate: string) => string;
}

/** Accept only real calendar dates in the application's YYYY-MM-DD format. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Adds exact calendar days to a YYYY-MM-DD date string.
 */
export function addCalendarDaysToDate(dateStr: string, days: number): string {
  if (!isCalendarDate(dateStr) || !Number.isSafeInteger(days)) throw new RangeError('Invalid calendar date or day offset');
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().split('T')[0];
}

/**
 * Adds exact calendar months to a YYYY-MM-DD date string using true calendar month arithmetic.
 * Handles month-end clamping (e.g. Aug 31 + 6 months -> Feb 28/29).
 */
export function addCalendarMonthsToDate(dateStr: string, months: number): string {
  if (!isCalendarDate(dateStr) || !Number.isSafeInteger(months)) throw new RangeError('Invalid calendar date or month offset');
  const [year, month, day] = dateStr.split('-').map(Number);
  const totalMonths = (month - 1) + months;
  const targetYear = year + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1; // 1-12
  
  // Find last day of target month (day 0 of month+1 is last day of month)
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInTargetMonth);
  
  const yyyy = String(targetYear).padStart(4, '0');
  const mm = String(targetMonth).padStart(2, '0');
  const dd = String(targetDay).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const REACTIVATION_STAGES: ReactivationStageDef[] = [
  { code: '7D', intentKeyPrefix: 'REACTIVATION_7D', calculateDueDate: (d) => addCalendarDaysToDate(d, 7) },
  { code: '30D', intentKeyPrefix: 'REACTIVATION_30D', calculateDueDate: (d) => addCalendarDaysToDate(d, 30) },
  { code: '60D', intentKeyPrefix: 'REACTIVATION_60D', calculateDueDate: (d) => addCalendarDaysToDate(d, 60) },
  { code: '6M', intentKeyPrefix: 'REACTIVATION_6M', calculateDueDate: (d) => addCalendarMonthsToDate(d, 6) },
  { code: '12M', intentKeyPrefix: 'REACTIVATION_12M', calculateDueDate: (d) => addCalendarMonthsToDate(d, 12) },
  { code: '18M', intentKeyPrefix: 'REACTIVATION_18M', calculateDueDate: (d) => addCalendarMonthsToDate(d, 18) },
  { code: '24M', intentKeyPrefix: 'REACTIVATION_24M', calculateDueDate: (d) => addCalendarMonthsToDate(d, 24) },
  { code: '30M', intentKeyPrefix: 'REACTIVATION_30M', calculateDueDate: (d) => addCalendarMonthsToDate(d, 30) },
  { code: '36M', intentKeyPrefix: 'REACTIVATION_36M', calculateDueDate: (d) => addCalendarMonthsToDate(d, 36) },
];

export interface ReactivationDispatchResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  stageCode?: string;
  intentKey?: string;
  dispatchId?: string;
  messageId?: string;
  providerStatus?: string;
  providerMessageId?: string | null;
  failureReason?: string | null;
  wouldDispatch?: boolean;
}

export interface ProcessReactivationCycleInput {
  cycleId: string;
  gymId: string;
  asOfDate?: string; // YYYY-MM-DD, defaults to today
  prisma?: PrismaClient;
  customProvider?: WhatsAppProviderFn;
  dryRun?: boolean; // If true, calculates eligibility with ZERO database writes or provider calls
}

/**
 * Authoritatively processes the expired follow-up lifecycle for a single MembershipCycle.
 * Implements:
 * - Active reactivation ReminderConfig check
 * - Tenant isolation
 * - Expired cycle verification
 * - Renewal stop check (skips if member renewed into a later active cycle)
 * - Consent check (CONSENTED only)
 * - Valid WhatsApp mobile check
 * - Monotonic Stage Progression (Highest-Dispatched-Stage Rule: earlier stages never backfilled)
 * - Missed check policy: chooses latest unsent passed milestone, maximum ONE stage per run
 * - Terminal >36M stop: permanently complete after 36M stage
 * - P2002 race protection on ReminderDispatch.logicalIntentKey
 * - Failure isolation (zero alterations to payment or cycle status on provider error)
 */
export async function processReactivationForCycle(
  input: ProcessReactivationCycleInput
): Promise<ReactivationDispatchResult> {
  const prismaInstance = input.prisma || new PrismaClient();
  const cleanGymId = input.gymId?.trim();
  const cleanCycleId = input.cycleId?.trim();

  if (!cleanGymId || !cleanCycleId) {
    return { ok: false, skipped: true, reason: 'Invalid gymId or cycleId' };
  }

  const todayStr = input.asOfDate || new Date().toISOString().split('T')[0];
  if (!isCalendarDate(todayStr)) {
    return { ok: false, skipped: true, reason: 'Invalid evaluation date' };
  }

  // 1. Authoritative Config check
  const config = await prismaInstance.reminderConfig.findUnique({
    where: {
      gymId_type: {
        gymId: cleanGymId,
        type: 'reactivation'
      }
    }
  });

  if (!config || !config.is_active) {
    return {
      ok: false,
      skipped: true,
      reason: 'Reactivation follow-up automation is disabled for this gym'
    };
  }

  // 2. Authoritative Cycle & Member re-query
  const cycle = await prismaInstance.membershipCycle.findUnique({
    where: { id: cleanCycleId },
    include: {
      member: true,
      gym: true
    }
  });

  if (!cycle) {
    return { ok: false, skipped: true, reason: 'Membership cycle not found' };
  }

  // Multi-tenant check
  if (cycle.gymId !== cleanGymId || cycle.member.gymId !== cleanGymId) {
    return { ok: false, skipped: true, reason: 'Cross-gym mismatch: cycle or member belongs to another gym' };
  }

  if (!isCalendarDate(cycle.expiryDate)) {
    return { ok: false, skipped: true, reason: 'Invalid cycle expiry date' };
  }

  // 3. Expiration check: cycle must be expired
  const isCycleExpired = cycle.status === 'EXPIRED' || cycle.expiryDate < todayStr;
  if (!isCycleExpired) {
    return { ok: false, skipped: true, reason: 'Cycle is not expired' };
  }

  // 4. Renewal Stop: Member has renewed into a later active cycle
  // Check if member has any newer cycle (cycleNumber > current) that is active or unexpired
  const laterCycles = await prismaInstance.membershipCycle.findMany({
    where: {
      memberId: cycle.memberId,
      gymId: cleanGymId,
      cycleNumber: { gt: cycle.cycleNumber }
    }
  });

  const hasRenewedActiveCycle = laterCycles.some(
    (c) => c.status === 'ACTIVE' || c.expiryDate >= todayStr
  );

  if (hasRenewedActiveCycle || cycle.member.status === 'Active') {
    return {
      ok: false,
      skipped: true,
      reason: 'Member renewed into a later active cycle; old cycle follow-up stopped'
    };
  }

  // 5. Consent check: CONSENTED only
  if (cycle.member.whatsappConsentStatus !== 'CONSENTED') {
    return {
      ok: false,
      skipped: true,
      reason: `Member WhatsApp consent status is '${cycle.member.whatsappConsentStatus}'; CONSENTED required`
    };
  }

  // Verify consent is active and belongs to the current phone.
  if (cycle.member.whatsappConsentWithdrawnAt) {
    return {
      ok: false,
      skipped: true,
      reason: 'WhatsApp consent has been withdrawn'
    };
  }
  const currentConsentPhone = normalizeIndianMobile(cycle.member.phone);
  const recordedConsentPhone = normalizeIndianMobile(
    cycle.member.whatsappConsentPhone
  );
  if (
    !currentConsentPhone ||
    !recordedConsentPhone ||
    currentConsentPhone !== recordedConsentPhone
  ) {
    return {
      ok: false,
      skipped: true,
      reason: 'WhatsApp consent does not match the current phone number'
    };
  }

  // 6. Valid Phone check
  const phoneDigits = toProviderPhoneDigits(cycle.member.phone);
  if (!phoneDigits) {
    return {
      ok: false,
      skipped: true,
      reason: 'Invalid or missing Indian mobile phone number'
    };
  }

  // 7. Find existing dispatches for this cycle
  const existingDispatches = await prismaInstance.reminderDispatch.findMany({
    where: {
      cycleId: cleanCycleId
    },
    select: {
      id: true,
      logicalIntentKey: true,
      status: true,
      providerStatus: true,
      providerMessageId: true,
      updatedAt: true
    }
  });

  // Determine the HIGHEST stage index already reserved/dispatched for this cycle.
  // Stage order: 0: 7D, 1: 30D, 2: 60D, 3: 6M, 4: 12M, 5: 18M, 6: 24M, 7: 30M, 8: 36M.
  let highestDispatchedIndex = -1;
  for (const d of existingDispatches) {
    if (!['SENT', 'DELIVERED'].includes(d.status) || d.providerStatus === 'test_mode') continue;
    for (let i = 0; i < REACTIVATION_STAGES.length; i++) {
      if (d.logicalIntentKey.startsWith(`${REACTIVATION_STAGES[i].intentKeyPrefix}:`)) {
        if (i > highestDispatchedIndex) {
          highestDispatchedIndex = i;
        }
      }
    }
  }

  // Terminal 36M Rule: If 36M (index 8) was already dispatched, cycle follow-up is permanently complete
  if (highestDispatchedIndex >= REACTIVATION_STAGES.length - 1) {
    return {
      ok: true,
      skipped: true,
      reason: 'Terminal 36M stage already dispatched; cycle follow-up permanently complete'
    };
  }

  // Monotonic Progression & Highest-Dispatched-Stage Rule:
  // Only evaluate stages STRICTLY AFTER the highest already-dispatched stage.
  // Earlier stages are obsolete and MUST NOT be backfilled!
  const futureStages = REACTIVATION_STAGES.slice(highestDispatchedIndex + 1);

  // Filter future stages whose dueDate has arrived (dueDate <= todayStr)
  const eligibleStages = futureStages.filter((stage) => {
    const stageDueDate = stage.calculateDueDate(cycle.expiryDate);
    return stageDueDate <= todayStr;
  });

  if (eligibleStages.length === 0) {
    return {
      ok: true,
      skipped: true,
      reason: 'No subsequent follow-up milestone has arrived yet'
    };
  }

  // Missed Check Policy: Maximum ONE message per run. Pick the LATEST eligible milestone.
  const targetStage = eligibleStages[eligibleStages.length - 1];  // An unresolved earlier milestone must block later stages.
  const targetStageIndex = REACTIVATION_STAGES.indexOf(targetStage);
  const unresolvedEarlierDispatch = existingDispatches.find((d) => {
    const dispatchStageIndex = REACTIVATION_STAGES.findIndex((stage) =>
      d.logicalIntentKey.startsWith(`${stage.intentKeyPrefix}:`)
    );
    return dispatchStageIndex >= 0 &&
      dispatchStageIndex < targetStageIndex &&
      (
        d.status === 'QUEUED' ||
        d.providerStatus === 'pending' ||
        d.providerStatus === 'unknown_outcome'
      );
  });
  if (unresolvedEarlierDispatch) {
    return {
      ok: false,
      skipped: true,
      reason: 'Earlier reactivation milestone has an unresolved provider outcome'
    };
  }
  const intentKey = `${targetStage.intentKeyPrefix}:${cleanCycleId}`;

  // Read-only dry-run check: return prediction with ZERO mutations
  if (input.dryRun) {
    return {
      ok: true,
      wouldDispatch: true,
      stageCode: targetStage.code,
      intentKey
    };
  }

  if (!input.customProvider && process.env.ENABLE_WHATSAPP_TEST_SEND !== 'true') {
    return { ok: false, skipped: true, reason: 'WhatsApp sending is disabled', stageCode: targetStage.code, intentKey };
  }

  // Reuse a known simulated or explicitly retryable intent. Never reclaim
  // an in-flight attempt whose provider outcome is unknown.
  let dispatchRecord: { id: string };
  const existingIntent = existingDispatches.find(d => d.logicalIntentKey === intentKey);
  if (existingIntent) {
    const reclaimable = !existingIntent.providerMessageId && (
      (existingIntent.providerStatus === 'test_mode' && ['SENT', 'FAILED'].includes(existingIntent.status)) ||
      (existingIntent.status === 'FAILED' && existingIntent.providerStatus === 'retryable_failure')
    );
    if (!reclaimable) {
      return { ok: false, skipped: true, reason: 'Intent already claimed or requires reconciliation', intentKey };
    }
    const claim = await prismaInstance.reminderDispatch.updateMany({
      where: {
        id: existingIntent.id, status: existingIntent.status,
        providerStatus: existingIntent.providerStatus, providerMessageId: null,
        updatedAt: existingIntent.updatedAt
      },
      data: {
        status: 'QUEUED', providerStatus: 'pending', messageId: null,
        attemptCount: { increment: 1 }, lastAttemptAt: new Date()
      }
    });
    if (claim.count !== 1) {
      return { ok: false, skipped: true, reason: 'Intent already claimed', intentKey };
    }
    dispatchRecord = existingIntent;
  } else {
    try {
      dispatchRecord = await prismaInstance.reminderDispatch.create({
        data: {
          gymId: cleanGymId, memberId: cycle.memberId, cycleId: cleanCycleId,
          reminderType: 'reactivation', templateName: 'gym_member_reactivation',
          templateLanguage: 'en_IN', status: 'QUEUED', logicalIntentKey: intentKey,
          provider: 'meta', attemptCount: 1, lastAttemptAt: new Date()
        }
      });
    } catch (createErr: any) {
      if (createErr?.code === 'P2002') {
        return { ok: false, skipped: true, reason: 'Concurrent intent already claimed', intentKey };
      }
      throw createErr;
    }
  }

  // 9. Reserve Message row
  const message = await prismaInstance.message.create({
    data: {
      type: 'Reactivation',
      gymId: cleanGymId,
      memberId: cycle.memberId,
      templateName: 'gym_member_reactivation',
      status: 'QUEUED',
      channel: 'WHATSAPP',
      provider: 'meta',
      sent_at: new Date().toISOString()
    }
  });

  // Link message to dispatchRecord
  await prismaInstance.reminderDispatch.update({
    where: { id: dispatchRecord.id },
    data: { messageId: message.id }
  });

  // 10. Prepare WhatsApp Cloud API Payload
  // Variables: {{1}} Member Name, {{2}} Gym Name
  const memberName = cycle.member.name?.trim() || 'Member';
  const gymName = cycle.gym.name?.trim() || 'Your Gym';

  const templateInput: WhatsAppTemplateSendInput = {
    to: cycle.member.phone,
    templateName: 'gym_member_reactivation',
    languageCode: 'en_IN',
    bodyParameters: [memberName, gymName]
  };

  let providerResult: MetaProviderResult;
  try {
    providerResult = await (input.customProvider || sendWhatsAppTemplate)(templateInput);
  } catch (error) {
    const failureReason = error instanceof Error ? error.message : 'Unknown provider exception';
    await prismaInstance.message.update({
      where: { id: message.id },
      data: {
        status: 'QUEUED',
        providerStatus: 'unknown_outcome',
        failureReason
      }
    });
    await prismaInstance.reminderDispatch.update({
      where: { id: dispatchRecord.id },
      data: {
        status: 'QUEUED',
        providerStatus: 'unknown_outcome',
        lastAttemptAt: new Date()
      }
    });
    return {
      ok: false,
      stageCode: targetStage.code,
      intentKey,
      dispatchId: dispatchRecord.id,
      messageId: message.id,
      providerStatus: 'unknown_outcome',
      failureReason
    };
  }

  // 12. Update Message and ReminderDispatch rows
  if (providerResult.ok && providerResult.providerMessageId?.trim()) {
    const finalProviderMessageId = providerResult.providerMessageId;
    const finalProviderStatus = providerResult.providerStatus || 'accepted';

    await prismaInstance.message.update({
      where: { id: message.id },
      data: {
        status: 'SENT',
        providerMessageId: finalProviderMessageId,
        providerStatus: finalProviderStatus,
        failureReason: null
      }
    });

    await prismaInstance.reminderDispatch.update({
      where: { id: dispatchRecord.id },
      data: {
        status: 'SENT',
        providerMessageId: finalProviderMessageId,
        providerStatus: finalProviderStatus,
        lastAttemptAt: new Date()
      }
    });

    return {
      ok: true,
      stageCode: targetStage.code,
      intentKey,
      dispatchId: dispatchRecord.id,
      messageId: message.id,
      providerStatus: finalProviderStatus,
      providerMessageId: finalProviderMessageId
    };
  } else {
    // Provider failure: Record failure, DO NOT modify financial or membership data
    const failureReason =
      'failureReason' in providerResult && providerResult.failureReason
        ? providerResult.failureReason
        : 'Provider rejected reactivation message';

    await prismaInstance.message.update({
      where: { id: message.id },
      data: {
        status: 'FAILED',
        providerStatus: 'retryable' in providerResult && providerResult.retryable ? 'retryable_failure' : 'failed',
        failureReason
      }
    });

    await prismaInstance.reminderDispatch.update({
      where: { id: dispatchRecord.id },
      data: {
        status: 'FAILED',
        providerStatus: 'retryable' in providerResult && providerResult.retryable ? 'retryable_failure' : 'failed',
        lastAttemptAt: new Date()
      }
    });

    return {
      ok: false,
      stageCode: targetStage.code,
      intentKey,
      dispatchId: dispatchRecord.id,
      messageId: message.id,
      providerStatus: 'failed',
      failureReason
    };
  }
}

/**
 * Evaluates all expired cycles in the gym and processes eligible reactivation milestones.
 * Respects:
 * - One milestone per expired cycle per run
 * - Monotonic progression (no backfilling)
 * - Active reactivation configuration
 * - Renewal stop
 * - Consent check
 */
export async function evaluateReactivationRemindersForGym(
  gymId: string,
  options?: {
    asOfDate?: string;
    prisma?: PrismaClient;
    customProvider?: WhatsAppProviderFn;
    dryRun?: boolean;
  }
): Promise<{
  gymId: string;
  configActive: boolean;
  evaluatedCycles: number;
  dispatched: ReactivationDispatchResult[];
  failedCycles: number;
  skippedCycles: number;
}> {
  const prismaInstance = options?.prisma || new PrismaClient();
  const cleanGymId = gymId.trim();

  const config = await prismaInstance.reminderConfig.findUnique({
    where: {
      gymId_type: {
        gymId: cleanGymId,
        type: 'reactivation'
      }
    }
  });

  if (!config || !config.is_active) {
    return {
      gymId: cleanGymId,
      configActive: false,
      evaluatedCycles: 0,
      dispatched: [],
      failedCycles: 0,
      skippedCycles: 0
    };
  }

  const todayStr = options?.asOfDate || new Date().toISOString().split('T')[0];

  // Fetch candidate expired cycles
  const candidateCycles = await prismaInstance.membershipCycle.findMany({
    where: {
      gymId: cleanGymId,
      OR: [
        { status: 'EXPIRED' },
        { expiryDate: { lt: todayStr } }
      ]
    },
    include: {
      member: true
    },
    orderBy: {
      cycleNumber: 'desc'
    }
  });

  const dispatchedResults: ReactivationDispatchResult[] = [];
  let failedCycles = 0;
  let skippedCycles = 0;

  for (const cycle of candidateCycles) {
    try {
      const result = await processReactivationForCycle({
        cycleId: cycle.id,
        gymId: cleanGymId,
        asOfDate: todayStr,
        prisma: prismaInstance,
        customProvider: options?.customProvider,
        dryRun: options?.dryRun
      });
      if (result.skipped) skippedCycles++;
      else if (!result.ok) failedCycles++;
      else dispatchedResults.push(result);
    } catch {
      // A failed evaluation should not hide the remaining cycles in this gym.
      failedCycles++;
    }
  }

  return {
    gymId: cleanGymId,
    configActive: true,
    evaluatedCycles: candidateCycles.length,
    dispatched: dispatchedResults,
    failedCycles,
    skippedCycles
  };
}

export interface AllGymsReactivationSummary {
  gymsChecked: number;
  gymsSucceeded: number;
  gymsFailed: number;
  totalDispatched: number;
  totalSkipped: number;
  totalFailedCycles: number;
  totalWouldDispatch: number;
}

/**
 * Phase A5.28C4: Evaluates expired follow-up reminders for ALL gyms where
 * ReminderConfig type='reactivation' and is_active=true.
 * 
 * Rules:
 * - Queries only enabled gyms (disabled gyms are completely excluded).
 * - Gym failure isolation: each gym evaluation runs in its own try/catch.
 * - One gym's error never aborts subsequent gyms.
 * - Returns safe operational summary (no sensitive member/tenant details).
 */
export async function evaluateReactivationForAllEnabledGyms(
  options?: {
    asOfDate?: string;
    prisma?: PrismaClient;
    customProvider?: WhatsAppProviderFn;
    dryRun?: boolean;
    forcedGymFailureId?: string; // Testing hook for partial failure simulation
  }
): Promise<AllGymsReactivationSummary> {
  const prismaInstance = options?.prisma || new PrismaClient();

  // 1. Query ReminderConfig where type='reactivation' and is_active=true
  const activeConfigs = await prismaInstance.reminderConfig.findMany({
    where: {
      type: 'reactivation',
      is_active: true
    },
    select: {
      gymId: true
    }
  });

  const enabledGymIds = Array.from(new Set(activeConfigs.map((c) => c.gymId)));

  let gymsSucceeded = 0;
  let gymsFailed = 0;
  let totalDispatched = 0;
  let totalSkipped = 0;
  let totalFailedCycles = 0;
  let totalWouldDispatch = 0;

  for (const gymId of enabledGymIds) {
    try {
      if (options?.forcedGymFailureId && options.forcedGymFailureId === gymId) {
        throw new Error(`Simulated forced error for gym ${gymId}`);
      }

      const result = await evaluateReactivationRemindersForGym(gymId, options);
      if (result.failedCycles > 0) gymsFailed++;
      else gymsSucceeded++;
      totalWouldDispatch += result.dispatched.filter(item => item.wouldDispatch).length;
      totalDispatched += result.dispatched.filter(item => !item.wouldDispatch).length;
      totalSkipped += result.skippedCycles;
      totalFailedCycles += result.failedCycles;
    } catch (err: any) {
      gymsFailed++;
      console.error(`[Reactivation All-Gym Error] Evaluation failed for gym ${gymId}:`, err?.message || err);
    }
  }

  return {
    gymsChecked: enabledGymIds.length,
    gymsSucceeded,
    gymsFailed,
    totalDispatched,
    totalSkipped,
    totalFailedCycles,
    totalWouldDispatch
  };
}

/**
 * Phase A5.28C4: Validates Bearer token authentication against INTERNAL_CRON_SECRET.
 * Requirements:
 * - Constant-time comparison using crypto.timingSafeEqual.
 * - Checks buffer lengths before calling timingSafeEqual (timingSafeEqual throws if lengths differ).
 * - Fails closed if INTERNAL_CRON_SECRET is missing.
 * - Never logs provided token.
 */
export function validateInternalCronAuth(authHeader?: string): {
  authorized: boolean;
  error?: string;
  status: number;
} {
  const expectedSecret = process.env.INTERNAL_CRON_SECRET?.trim();
  if (!expectedSecret) {
    console.error('[Internal Cron Auth] INTERNAL_CRON_SECRET is not configured on server.');
    return { authorized: false, error: 'Internal automation service is not configured', status: 500 };
  }

  if (expectedSecret.length < 32) {
    console.error('[Internal Cron Auth] INTERNAL_CRON_SECRET is shorter than minimum required 32 characters.');
    return { authorized: false, error: 'Internal automation service secret is insufficiently secure', status: 500 };
  }

  if (!authHeader || typeof authHeader !== 'string') {
    return { authorized: false, error: 'Missing Authorization header', status: 401 };
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return { authorized: false, error: 'Malformed Authorization header. Format: Bearer <token>', status: 401 };
  }

  const providedToken = parts[1];

  const expectedBuffer = Buffer.from(expectedSecret, 'utf8');
  const providedBuffer = Buffer.from(providedToken, 'utf8');

  // CRITICAL: timingSafeEqual throws if Buffer lengths differ
  if (expectedBuffer.length !== providedBuffer.length) {
    return { authorized: false, error: 'Invalid authorization token', status: 403 };
  }

  const isMatch = crypto.timingSafeEqual(expectedBuffer, providedBuffer);
  if (!isMatch) {
    return { authorized: false, error: 'Invalid authorization token', status: 403 };
  }

  return { authorized: true, status: 200 };
}

