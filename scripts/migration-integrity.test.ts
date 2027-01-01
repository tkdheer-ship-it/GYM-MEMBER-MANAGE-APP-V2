import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = process.cwd();

test('tenant integrity migration preflights reminder-to-message gym and member mismatches', async () => {
  const sql = await readFile(`${root}/prisma/migrations/20261229140000_add_reliability_cursors_and_receipt_outbox/migration.sql`, 'utf8');
  assert.match(sql, /JOIN "Message" m ON m\."id" = d\."messageId"/);
  assert.match(sql, /d\."gymId" IS DISTINCT FROM m\."gymId"/);
  assert.match(sql, /d\."memberId" IS DISTINCT FROM m\."memberId"/);
  assert.match(sql, /RAISE EXCEPTION/);
  assert.match(sql, /FOREIGN KEY \("messageId", "gymId", "memberId"\)/);
  assert.match(sql, /REFERENCES "Message"\("id", "gymId", "memberId"\)/);
});

test('cycle deletion product permissions remain explicitly undecided in readiness documentation', async () => {
  const doc = await readFile(`${root}/docs/PRODUCTION_READINESS.md`, 'utf8');
  assert.match(doc, /Payment\.cycleId.*RenewalRequest\.cycleId.*SET NULL/i);
  assert.match(doc, /This schema policy does not authorize staff deletion/i);
  assert.match(doc, /Product decisions are still needed about whether gym staff may delete cycles/i);
  assert.match(doc, /isolated disposable PostgreSQL/i);
});

test('cycle deletion migration preserves composite tenant checks while nulling only cycle IDs', async () => {
  const sql = await readFile(`${root}/prisma/migrations/20261229150000_preserve_history_on_cycle_delete/migration.sql`, 'utf8');
  assert.match(sql, /Payment_cycleId_fkey/);
  assert.match(sql, /RenewalRequest_cycleId_fkey/);
  assert.match(sql, /ReminderDispatch_cycleId_fkey/);
  assert.equal((sql.match(/ON DELETE SET NULL/g) || []).length, 3);
  assert.equal((sql.match(/DEFERRABLE INITIALLY DEFERRED/g) || []).length, 3);
  assert.match(sql, /payment cycle tenant mismatch/);
  assert.match(sql, /renewal cycle tenant mismatch/);
  assert.match(sql, /dispatch cycle tenant mismatch/);
  assert.match(sql, /BEGIN;/);
  assert.match(sql, /COMMIT;/);
});

test('receipt outbox enforces a single provider message ID and supports gym-scoped summary queries', async () => {
  const schema = await readFile(`${root}/prisma/schema.prisma`, 'utf8');
  const sql = await readFile(`${root}/prisma/migrations/20261229140000_add_reliability_cursors_and_receipt_outbox/migration.sql`, 'utf8');
  assert.match(schema, /providerMessageId String\? @unique/);
  assert.match(sql, /CREATE UNIQUE INDEX "PaymentReceiptOutbox_providerMessageId_key"/);
  assert.match(schema, /@@index\(\[gymId, id\]\)/);
  assert.match(sql, /CREATE INDEX "Payment_gymId_id_idx"/);
});

test('distributed job leases and run history have fencing, expiry, and lookup indexes', async () => {
  const schema = await readFile(`${root}/prisma/schema.prisma`, 'utf8');
  const sql = await readFile(`${root}/prisma/migrations/20261229160000_add_distributed_job_leases/migration.sql`, 'utf8');
  const historySql = await readFile(`${root}/prisma/migrations/20261229170000_add_job_run_history/migration.sql`, 'utf8');
  assert.match(schema, /model AutomationJobLease[\s\S]*?fence\s+BigInt[\s\S]*?leaseExpiresAt\s+DateTime/);
  assert.match(schema, /model AutomationJobRun[\s\S]*?@@unique\(\[jobKey, fence\]\)/);
  assert.match(sql, /CREATE TABLE "AutomationJobLease"/);
  assert.match(sql, /CREATE INDEX "AutomationJobLease_leaseExpiresAt_idx"/);
  assert.match(historySql, /CREATE UNIQUE INDEX "AutomationJobRun_jobKey_fence_key"/);
  assert.match(historySql, /CREATE INDEX "AutomationJobRun_jobKey_startedAt_idx"/);
});
