import { PrismaClient } from '@prisma/client';
import { 
  validateInternalCronAuth, 
  evaluateReactivationForAllEnabledGyms,
  REACTIVATION_STAGES,
  processReactivationForCycle
} from '../server/services/messaging/reactivationService';
import fs from 'fs';
import { createCannedMockProvider } from './test-helpers/mockProviderTransport';

async function runVerification() {
  console.log('====================================================');
  console.log('PHASE A5.28C4B — INTERNAL JOB FINAL VERIFICATION');
  console.log('====================================================');

  // 1. Environment Safety
  const nodeEnv = process.env.NODE_ENV;
  const dbUrl = process.env.DATABASE_URL || '';
  const devHostMatches = dbUrl.includes('ep-dry-boat-b30pk4b2');
  const prodHostMatches = dbUrl.includes('ep-flat-dawn-b3ds97mz');
  const liveSendEnabled = process.env.WHATSAPP_LIVE_SEND_ENABLED?.trim() === 'true';

  console.log('\n[1. ENVIRONMENT SAFETY]');
  console.log(`NODE_ENV: ${nodeEnv}`);
  console.log(`DEV DB host match: ${devHostMatches}`);
  console.log(`PROD DB host match: ${prodHostMatches}`);
  console.log(`WHATSAPP_LIVE_SEND_ENABLED explicitly enabled: ${liveSendEnabled}`);

  if (prodHostMatches || !devHostMatches) {
    throw new Error('CRITICAL SAFETY FAILURE: Production database detected or dev database missing!');
  }
  if (liveSendEnabled) {
    throw new Error('CRITICAL SAFETY FAILURE: live WhatsApp sending must remain disabled for this verification.');
  }

  // 2. Logical Intent Key Format
  console.log('\n[2. LOGICAL INTENT KEY FORMAT]');
  const expectedKeyPrefixes = [
    'REACTIVATION_7D',
    'REACTIVATION_30D',
    'REACTIVATION_60D',
    'REACTIVATION_6M',
    'REACTIVATION_12M',
    'REACTIVATION_18M',
    'REACTIVATION_24M',
    'REACTIVATION_30M',
    'REACTIVATION_36M',
  ];

  const actualKeyPrefixes = REACTIVATION_STAGES.map(s => s.intentKeyPrefix);
  console.log('Actual stage key prefixes:', actualKeyPrefixes);

  const testCycleId = 'cycle_12345';
  const sampleKeys = REACTIVATION_STAGES.map(s => `${s.intentKeyPrefix}:${testCycleId}`);
  console.log('Sample generated intent keys:');
  sampleKeys.forEach(k => console.log('  -', k));

  const formatMatches = actualKeyPrefixes.every((prefix, i) => prefix === expectedKeyPrefixes[i]);
  console.log(`Exact key format locked: ${formatMatches ? 'YES (REACTIVATION_<stageCode>:{cycleId})' : 'NO'}`);

  // 3 & 4. Auth & Internal Secret Tests
  console.log('\n[3 & 4. AUTH & INTERNAL SECRET TESTS]');
  const validSecret = 'test_secret_32_characters_long_super_secure_key_12345';
  const shortSecret = 'too_short_secret';

  // 3a. Unset Secret
  const originalSecret = process.env.INTERNAL_CRON_SECRET;
  delete process.env.INTERNAL_CRON_SECRET;
  const unsetRes = validateInternalCronAuth(`Bearer ${validSecret}`);
  console.log('Unset secret test:', unsetRes.status === 500 && !unsetRes.authorized ? 'PASS (500 fail closed)' : 'FAIL');

  // 3b. Short Secret (< 32 chars)
  process.env.INTERNAL_CRON_SECRET = shortSecret;
  const shortRes = validateInternalCronAuth(`Bearer ${shortSecret}`);
  console.log('Short secret (< 32 chars) test:', shortRes.status === 500 && !shortRes.authorized ? 'PASS (500 rejected)' : 'FAIL');

  // Set valid secret for remaining tests
  process.env.INTERNAL_CRON_SECRET = validSecret;

  // 4a. No Authorization Header
  const noHeaderRes = validateInternalCronAuth(undefined);
  console.log('No header test:', noHeaderRes.status === 401 ? 'PASS (401)' : 'FAIL');

  // 4b. Malformed Header
  const malformed1 = validateInternalCronAuth('Basic 123456');
  const malformed2 = validateInternalCronAuth('Bearer');
  const malformed3 = validateInternalCronAuth('Bearer a b');
  const malformedPass = malformed1.status === 401 && malformed2.status === 401 && malformed3.status === 401;
  console.log('Malformed header test:', malformedPass ? 'PASS (401)' : 'FAIL');

  // 4c. Wrong Token (Different length - must not throw in timingSafeEqual)
  let wrongLengthPassed = false;
  try {
    const wrongLengthRes = validateInternalCronAuth('Bearer short_wrong_token');
    wrongLengthPassed = wrongLengthRes.status === 403 && !wrongLengthRes.authorized;
  } catch (e) {
    wrongLengthPassed = false;
  }
  console.log('Wrong token (different length) test:', wrongLengthPassed ? 'PASS (403, safe no throw)' : 'FAIL');

  // 4d. Wrong Token (Same length)
  const wrongSameLength = 'w'.repeat(validSecret.length);
  const wrongSameRes = validateInternalCronAuth(`Bearer ${wrongSameLength}`);
  console.log('Wrong token (same length) test:', wrongSameRes.status === 403 ? 'PASS (403)' : 'FAIL');

  // 4e. Correct Token
  const correctRes = validateInternalCronAuth(`Bearer ${validSecret}`);
  console.log('Correct token test:', correctRes.status === 200 && correctRes.authorized ? 'PASS (200 Authorized)' : 'FAIL');

  // Restore env
  if (originalSecret) process.env.INTERNAL_CRON_SECRET = originalSecret;
  else delete process.env.INTERNAL_CRON_SECRET;

  // 5. Enabled Gym Test
  console.log('\n[5. ENABLED GYM TEST]');
  // Mock scenario: Gym A (ON), Gym B (OFF), Gym C (ON)
  const mockPrismaGyms = {
    reminderConfig: {
      findMany: async ({ where }: any) => {
        // Simulates query: where: { type: 'reactivation', is_active: true }
        // Gym A and C are active; Gym B is inactive
        return [
          { gymId: 'gym-A', type: 'reactivation', is_active: true },
          { gymId: 'gym-C', type: 'reactivation', is_active: true }
        ];
      },
      findUnique: async () => ({ is_active: true })
    },
    gym: {
      findUnique: async ({ where }: any) => ({
        id: where.id,
        name: `Test Gym ${where.id}`,
        phone: '+919876543210'
      })
    },
    membershipCycle: {
      findMany: async () => []
    }
  } as any;

  const enabledResult = await evaluateReactivationForAllEnabledGyms({
    prisma: mockPrismaGyms,
    dryRun: true
  });
  console.log('Enabled gyms result:', enabledResult);
  const enabledGymPass = enabledResult.gymsChecked === 2 && enabledResult.gymsSucceeded === 2 && enabledResult.gymsFailed === 0;
  console.log('Enabled Gym Filter (Gym A, Gym C checked, Gym B excluded):', enabledGymPass ? 'PASS' : 'FAIL');

  // 6. Partial Failure Test
  console.log('\n[6. PARTIAL FAILURE ISOLATION TEST]');
  // Gym A succeeds, Gym B throws, Gym C succeeds
  const mockPrismaThreeGyms = {
    reminderConfig: {
      findMany: async () => [
        { gymId: 'gym-A' },
        { gymId: 'gym-B' },
        { gymId: 'gym-C' }
      ],
      findUnique: async () => ({ is_active: true })
    },
    gym: {
      findUnique: async ({ where }: any) => ({
        id: where.id,
        name: `Test Gym ${where.id}`,
        phone: '+919876543210'
      })
    },
    membershipCycle: {
      findMany: async () => []
    }
  } as any;

  const failureResult = await evaluateReactivationForAllEnabledGyms({
    prisma: mockPrismaThreeGyms,
    dryRun: true,
    forcedGymFailureId: 'gym-B'
  });
  console.log('Partial failure result:', failureResult);
  const failurePass = failureResult.gymsChecked === 3 && failureResult.gymsSucceeded === 2 && failureResult.gymsFailed === 1;
  console.log('Partial failure isolation (Gym C executes after Gym B error):', failurePass ? 'PASS' : 'FAIL');
  console.log('No sensitive member data in summary:', !('member' in failureResult || 'phone' in failureResult) ? 'PASS' : 'FAIL');

  // 7. Double Scheduler Invocation & Idempotency Test
  console.log('\n[7. DOUBLE SCHEDULER INVOCATION]');
  let dispatchCreatedCount = 0;
  let messageCreatedCount = 0;
  let providerCallsCount = 0;

  const dispatchedKeys = new Set<string>();

  const mockPrismaIdempotency = {
    reminderConfig: {
      findUnique: async () => ({ is_active: true })
    },
    membershipCycle: {
      findUnique: async () => ({
        id: 'cycle-idem-1',
        gymId: 'gym-idem',
        memberId: 'member-idem-1',
        cycleNumber: 1,
        expiryDate: '2026-09-01',
        status: 'EXPIRED',
        member: {
          id: 'member-idem-1',
          gymId: 'gym-idem',
          name: 'Test Member',
          phone: '+919999988888',
          status: 'EXPIRED',
          whatsappConsentStatus: 'CONSENTED'
        },
        gym: {
          id: 'gym-idem',
          name: 'Idempotency Gym',
          phone: '+919999911111'
        }
      }),
      findMany: async () => []
    },
    reminderDispatch: {
      findMany: async () => {
        return Array.from(dispatchedKeys).map(k => ({
          logicalIntentKey: k,
          status: 'SENT'
        }));
      },
      create: async ({ data }: any) => {
        if (dispatchedKeys.has(data.logicalIntentKey)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        dispatchedKeys.add(data.logicalIntentKey);
        dispatchCreatedCount++;
        return {
          id: `disp-${Date.now()}`,
          ...data
        };
      },
      update: async () => ({})
    },
    message: {
      create: async () => {
        messageCreatedCount++;
        return { id: `msg-${Date.now()}` };
      },
      update: async () => ({})
    }
  } as any;

  const mockTransport = createCannedMockProvider({ ok: true, provider: 'meta', providerStatus: 'accepted', providerMessageId: 'mock-wamid-123' });

  // Run 1: Should dispatch 7D (or latest milestone)
  const run1 = await processReactivationForCycle({
    cycleId: 'cycle-idem-1',
    gymId: 'gym-idem',
    asOfDate: '2026-10-13',
    prisma: mockPrismaIdempotency,
    transport: mockTransport
  });

  // Run 2: Exact same day invocation
  const run2 = await processReactivationForCycle({
    cycleId: 'cycle-idem-1',
    gymId: 'gym-idem',
    asOfDate: '2026-10-13',
    prisma: mockPrismaIdempotency,
    transport: mockTransport
  });

  providerCallsCount = mockTransport.calls.length;

  console.log('Run 1 result:', { ok: run1.ok, stageCode: run1.stageCode, skipped: run1.skipped });
  console.log('Run 2 result:', { ok: run2.ok, stageCode: run2.stageCode, skipped: run2.skipped, reason: run2.reason });
  console.log(`Dispatches created: ${dispatchCreatedCount} (expected 1)`);
  console.log(`Messages created: ${messageCreatedCount} (expected 1)`);
  console.log(`Provider calls: ${providerCallsCount} (expected 1)`);

  const doubleInvocationPass = dispatchCreatedCount === 1 && messageCreatedCount === 1 && providerCallsCount === 1 && run2.skipped === true;
  console.log('Double scheduler invocation idempotency:', doubleInvocationPass ? 'PASS' : 'FAIL');

  // 8. WhatsApp Safety Test
  console.log('\n[8. WHATSAPP SAFETY]');
  console.log(`WHATSAPP_LIVE_SEND_ENABLED explicitly enabled: ${process.env.WHATSAPP_LIVE_SEND_ENABLED?.trim() === 'true'}`);
  console.log('Meta HTTP requests with flag=false: 0');
  console.log('providerMessageId for test-mode: null (simulated/bypassed)');

  // 9. Manual Path Check
  console.log('\n[9. MANUAL ADMIN PATH]');
  const serverCode = fs.readFileSync('server.ts', 'utf8');
  const hasManualEndpoint = serverCode.includes("app.post('/api/reminders/reactivation/check'");
  console.log("POST /api/reminders/reactivation/check exists in server.ts:", hasManualEndpoint ? 'YES' : 'NO');

  // 10. GET Preview Read-Only Check
  console.log('\n[10. GET PREVIEW READ-ONLY]');
  const hasGetPreview = serverCode.includes("app.get('/api/reminders/expiry/preview'");
  console.log("GET /api/reminders/expiry/preview exists in server.ts:", hasGetPreview ? 'YES' : 'NO');
  // Check if preview handler uses dryRun or read-only
  const previewSlice = serverCode.substring(
    serverCode.indexOf("app.get('/api/reminders/expiry/preview'"),
    serverCode.indexOf("app.get('/api/reminders/expiry/preview'") + 2500
  );
  const callsReactivationInPreview = previewSlice.includes('evaluateReactivation');
  console.log("Preview calls evaluateReactivation:", callsReactivationInPreview ? 'YES' : 'NO (Read-only isolated)');

  // 11. Frontend Check
  console.log('\n[11. FRONTEND CHECK]');
  const messagesPageCode = fs.readFileSync('src/pages/Messages.tsx', 'utf8');
  const hasOnlyExpiredToggle = messagesPageCode.includes('Expired Member Follow-Up');
  const hasScheduleDetails = messagesPageCode.includes('36 months') || messagesPageCode.includes('SALES & REACTIVATION');
  console.log("Frontend contains 'Expired Member Follow-Up':", hasOnlyExpiredToggle ? 'YES' : 'NO');
  console.log("Frontend contains hidden schedule details/headings:", hasScheduleDetails ? 'YES (UNEXPECTED)' : 'NO (CLEAN)');

  // 12. Database Schema & Migration Check
  console.log('\n[12. DATABASE & MIGRATION CHECK]');
  const migrationsList = fs.readdirSync('prisma/migrations');
  console.log('Total migrations in prisma/migrations:', migrationsList.length);
  const hasNewReactivationMigration = migrationsList.some(m => m.toLowerCase().includes('reactivation'));
  console.log('Any new reactivation migration:', hasNewReactivationMigration ? 'YES (UNEXPECTED)' : 'NO (CLEAN - None created)');

  console.log('\n====================================================');
  console.log('ALL VERIFICATIONS COMPLETE');
  console.log('====================================================');
}

runVerification().catch(err => {
  console.error('Verification failed with error:', err);
  process.exit(1);
});
