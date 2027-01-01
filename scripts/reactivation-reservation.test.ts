import assert from 'node:assert/strict';
import test from 'node:test';
import { reserveReactivationAttempt } from '../server/services/messaging/reactivationReservation';

function store() {
  let dispatch: any = null;
  const messages: any[] = [];
  let transactionIsolation: string | undefined;
  const tx: any = {
    reminderDispatch: {
      findUnique: async () => dispatch ? { ...dispatch } : null,
      create: async ({ data, select }: any) => {
        if (dispatch) throw Object.assign(new Error('duplicate intent'), { code: 'P2002' });
        dispatch = { id: 'dispatch-1', updatedAt: new Date('2026-01-01T00:00:00Z'), ...data };
        return select ? { id: dispatch.id } : { ...dispatch };
      },
      updateMany: async ({ where, data }: any) => {
        if (!dispatch || dispatch.id !== where.id || dispatch.gymId !== where.gymId ||
            dispatch.memberId !== where.memberId || dispatch.cycleId !== where.cycleId ||
            dispatch.status !== where.status || dispatch.providerStatus !== where.providerStatus ||
            dispatch.attemptCount !== (where.attemptCount?.lt ? dispatch.attemptCount : where.attemptCount) ||
            (where.providerMessageId === null && dispatch.providerMessageId != null)) return { count: 0 };
        dispatch = { ...dispatch, ...data, attemptCount: data.attemptCount?.increment
          ? dispatch.attemptCount + data.attemptCount.increment : dispatch.attemptCount };
        return { count: 1 };
      },
    },
    message: {
      create: async ({ data }: any) => {
        const row = { id: `message-${messages.length + 1}`, ...data };
        messages.push(row);
        return { id: row.id };
      },
    },
  };
  const prisma: any = {
    $transaction: async (callback: any, options: any) => {
      transactionIsolation = options?.isolationLevel;
      return callback(tx);
    },
  };
  return { prisma, get dispatch() { return dispatch; }, messages, get transactionIsolation() { return transactionIsolation; } };
}

test('reactivation reservation creates and links its Message in a serializable transaction', async () => {
  const db = store();
  const result = await reserveReactivationAttempt(db.prisma, {
    gymId: 'gym-a', memberId: 'member-a', cycleId: 'cycle-a', intentKey: 'REACTIVATION_7D:cycle-a',
    now: new Date('2026-01-01T00:00:00Z'),
  });

  assert.equal(result.reserved, true);
  assert.equal(db.transactionIsolation, 'Serializable');
  assert.equal(db.messages.length, 1);
  assert.equal(db.dispatch.providerStatus, 'submitting');
  assert.equal(db.dispatch.messageId, result.reserved ? result.messageId : null);
  assert.equal(db.messages[0].gymId, 'gym-a');
  assert.equal(db.messages[0].memberId, 'member-a');
  assert.equal(db.messages[0].providerStatus, 'submitting');
});

test('reactivation reservation refuses an intent owned by another tenant', async () => {
  const db = store();
  db.prisma.$transaction = async (callback: any, options: any) => {
    return callback({
      reminderDispatch: {
        findUnique: async () => ({ id: 'dispatch-other', gymId: 'gym-b', memberId: 'member-b', cycleId: 'cycle-b',
          status: 'QUEUED', providerStatus: 'pending', providerMessageId: null, updatedAt: new Date(),
          attemptCount: 1, maxAttempts: 3, nextAttemptAt: null }),
      },
      message: db.prisma.message,
    });
  };
  const result = await reserveReactivationAttempt(db.prisma, {
    gymId: 'gym-a', memberId: 'member-a', cycleId: 'cycle-a', intentKey: 'REACTIVATION_7D:cycle-a', now: new Date(),
  });
  assert.deepEqual(result, { reserved: false, reason: 'Intent identity mismatch' });
});
