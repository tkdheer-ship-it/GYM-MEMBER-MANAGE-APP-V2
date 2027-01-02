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

test('scheduled reactivation uses the verified Render route and internal secret', async () => {
  const workflow = await readFile('.github/workflows/reactivation-daily.yml', 'utf8');
  assert.match(workflow, /INTERNAL_CRON_SECRET:\s*\$\{\{\s*secrets\.INTERNAL_CRON_SECRET\s*\}\}/);
  assert.match(workflow, /uses:\s*actions\/checkout@11bd71901bbe5b1630ceea73d27597364c9af683/);
  assert.match(workflow, /persist-credentials:\s*false/);
  assert.match(workflow, /node scripts\/reactivation-job-request\.cjs/);
  assert.doesNotMatch(workflow, /vars\.BACKEND_BASE_URL/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /cron:\s*'30 3 \* \* \*'/);
  const request = await readFile('scripts/reactivation-job-request.cjs', 'utf8');
  assert.match(request, /https:\/\/gym-member-manage-app-v2\.onrender\.com\/api\/internal\/jobs\/reactivation/);
  assert.doesNotMatch(request, /https:\/\/gym3\.in\/api\/internal\/jobs/);
  assert.match(workflow, /timeout-minutes:\s*10/);
  assert.match(workflow, /group: gym-member-reactivation-job/);
});

test('expiry and dues plus receipt recovery schedules use secure non-success-aware requests', async () => {
  for (const [file, cron, path] of [
    ['member-notifications-daily.yml', "'45 2 * * *'", '/api/internal/jobs/member-notifications'],
    ['payment-receipts-daily.yml', "'0 4 * * *'", '/api/internal/jobs/payment-receipts'],
  ]) {
    const workflow = await readFile(`.github/workflows/${file}`, 'utf8');
    assert.ok(workflow.includes(cron));
    assert.match(workflow, /vars\.BACKEND_BASE_URL/);
    assert.match(workflow, /secrets\.INTERNAL_CRON_SECRET/);
    assert.match(workflow, /protocol !== "https:"/);
    assert.ok(workflow.includes(path));
    assert.match(workflow, /--fail-with-body/);
    assert.match(workflow, /--connect-timeout 10/);
    assert.match(workflow, /--max-time 120/);
    assert.match(workflow, /409\/503/);
    assert.doesNotMatch(workflow, /workflow_dispatch/);
  }
});
