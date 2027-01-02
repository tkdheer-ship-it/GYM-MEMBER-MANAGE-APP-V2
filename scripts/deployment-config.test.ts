import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Vercel API rewrite remains an HTTPS route with the API path intact', async () => {
  const config = JSON.parse((await readFile('vercel.json', 'utf8')).replace(/^\uFEFF/, ''));
  const rule = config.rewrites.find((item: any) => item.source === '/api/:path*');
  assert.ok(rule);
  const destination = new URL(rule.destination.replace('/:path*', '/health'));
  assert.equal(destination.protocol, 'https:');
  assert.ok(destination.hostname);
  assert.equal(destination.username, '');
  assert.equal(destination.password, '');
  assert.equal(destination.pathname, '/api/health');
});

test('scheduled reactivation uses the required custom HTTPS route and internal secret', async () => {
  const workflow = await readFile('.github/workflows/reactivation-daily.yml', 'utf8');
  assert.match(workflow, /INTERNAL_CRON_SECRET:\s*\$\{\{\s*secrets\.INTERNAL_CRON_SECRET\s*\}\}/);
  assert.match(workflow, /uses:\s*actions\/checkout@11bd71901bbe5b1630ceea73d27597364c9af683/);
  assert.match(workflow, /persist-credentials:\s*false/);
  assert.match(workflow, /node scripts\/reactivation-job-request\.cjs/);
  assert.doesNotMatch(workflow, /vars\.BACKEND_BASE_URL/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /cron:\s*'30 3 \* \* \*'/);
  const request = await readFile('scripts/internal-job-request.cjs', 'utf8');
  assert.match(request, /https:\/\/gym3\.in\/api\/internal\/jobs\/reactivation/);
  assert.match(workflow, /timeout-minutes:\s*10/);
  assert.match(workflow, /group: gym-member-reactivation-job/);
});

test('scheduled notification and receipt jobs use the guarded request helper', async () => {
  for (const [file, cron, path, jobKind, concurrency] of [
    ['member-notifications-daily.yml', "'45 2 * * *'", '/api/internal/jobs/member-notifications', 'member-notifications', 'gym-member-notifications-job'],
    ['payment-receipts-daily.yml', "'0 4 * * *'", '/api/internal/jobs/payment-receipts', 'payment-receipts', 'gym-payment-receipt-recovery'],
  ]) {
    const workflow = await readFile(`.github/workflows/${file}`, 'utf8');
    assert.ok(workflow.includes(cron));
    assert.match(workflow, /vars\.BACKEND_BASE_URL/);
    assert.match(workflow, /secrets\.INTERNAL_CRON_SECRET/);
    assert.match(workflow, /uses:\s*actions\/checkout@11bd71901bbe5b1630ceea73d27597364c9af683/);
    assert.match(workflow, /persist-credentials:\s*false/);
    assert.match(workflow, /permissions:\s*\n\s+contents:\s*read/);
    assert.match(workflow, /node scripts\/internal-job-request\.cjs/);
    assert.match(workflow, new RegExp(`INTERNAL_JOB_KIND:\\s*${jobKind}`));
    assert.match(workflow, new RegExp(`group:\\s*${concurrency}`));
    assert.match(workflow, /cancel-in-progress:\s*false/);
    assert.doesNotMatch(workflow, /curl|RESPONSE=|echo "\$RESPONSE"/);
    assert.doesNotMatch(workflow, /workflow_dispatch/);
  }

  const helper = await readFile('scripts/internal-job-request.cjs', 'utf8');
  assert.ok(helper.includes('/api/internal/jobs/member-notifications'));
  assert.ok(helper.includes('/api/internal/jobs/payment-receipts'));
  assert.match(helper, /redirect:\s*'manual'/);
  assert.match(helper, /AbortSignal\.timeout\(REQUEST_TIMEOUT_MS\)/);
  assert.match(helper, /response\.status !== 200/);
});
