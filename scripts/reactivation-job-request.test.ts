import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RESPONSE_BODY_BYTES,
  REQUEST_TIMEOUT_MS,
  REACTIVATION_ENDPOINT,
  requestReactivationJob,
} from './reactivation-job-request.cjs';

function mockResponse(status: number, body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

const successfulSummary = JSON.stringify({
  gymsChecked: 1,
  gymsSucceeded: 1,
  gymsFailed: 0,
  totalDispatched: 0,
  totalSkipped: 22,
});

test('reactivation request targets the verified HTTPS Render route with POST auth', async () => {
  let requestUrl = '';
  let requestOptions: RequestInit | undefined;
  const exitCode = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async (url: RequestInfo | URL, options?: RequestInit) => {
      requestUrl = String(url);
      requestOptions = options;
      return mockResponse(200, successfulSummary);
    },
    log: () => {},
  });

  assert.equal(REACTIVATION_ENDPOINT, 'https://gym-member-manage-app-v2.onrender.com/api/internal/jobs/reactivation');
  assert.equal(new URL(requestUrl).protocol, 'https:');
  assert.equal(requestUrl, REACTIVATION_ENDPOINT);
  assert.equal(requestOptions?.method, 'POST');
  assert.equal((requestOptions?.headers as Record<string, string>).Authorization, 'Bearer test-cron-secret');
  assert.equal(requestOptions?.redirect, 'manual');
  assert.ok(requestOptions?.signal instanceof AbortSignal);
  assert.equal(REQUEST_TIMEOUT_MS, 120_000);
  assert.equal(exitCode, 0);
});

test('HTTP 200 reports status and succeeds', async () => {
  const output: string[] = [];
  const exitCode = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async () => mockResponse(200, successfulSummary, {
      server: 'render',
      'x-request-id': 'req-123',
    }),
    log: (line: string) => output.push(line),
  });

  assert.equal(exitCode, 0);
  assert.ok(output.includes('HTTP status: 200'));
  assert.ok(output.includes('server: render'));
  assert.ok(output.includes('x-request-id: req-123'));
  assert.ok(output.includes(`Response body (redacted): ${successfulSummary}`));

  const updatedSummary = JSON.stringify({
    ...JSON.parse(successfulSummary),
    totalFailedCycles: 0,
    totalUnresolvedCycles: 0,
    totalWouldDispatch: 0,
    gymsLimited: false,
    candidateLimitedGyms: 0,
  });
  const updatedEndpointExitCode = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async () => mockResponse(200, updatedSummary),
    log: () => {},
  });
  assert.equal(updatedEndpointExitCode, 0);
});

test('HTTP 429 logs safe diagnostics and returns failure without exposing secrets or retrying', async () => {
  const secret = 'test-cron-secret';
  const output: string[] = [];
  let requests = 0;
  const exitCode = await requestReactivationJob({
    secret,
    fetchImpl: async () => {
      requests++;
      return mockResponse(429, `{"error":"Bearer ${secret}","INTERNAL_CRON_SECRET":"${secret}"}`, {
        'retry-after': '60',
        server: 'cloudflare',
        'cf-ray': `ray-${secret}`,
        authorization: `Bearer ${secret}`,
      });
    },
    log: (line: string) => output.push(line),
  });
  const joined = output.join('\n');

  assert.equal(exitCode, 1);
  assert.equal(requests, 1);
  assert.ok(output.includes('HTTP status: 429'));
  assert.ok(output.includes('retry-after: 60'));
  assert.ok(output.includes('server: cloudflare'));
  assert.ok(output.includes('cf-ray: ray-[REDACTED]'));
  assert.match(joined, /Response body \(redacted\):/);
  assert.doesNotMatch(joined, /test-cron-secret/);
  assert.doesNotMatch(joined, /authorization:/i);
  assert.ok(output.includes('Reactivation endpoint returned a non-success HTTP status.'));
});

test('HTTP 401 and 403 authorization failures return nonzero without retrying', async () => {
  for (const status of [401, 403]) {
    let requests = 0;
    const output: string[] = [];
    const exitCode = await requestReactivationJob({
      secret: 'test-cron-secret',
      fetchImpl: async () => {
        requests++;
        return mockResponse(status, '{"error":"unauthorized"}');
      },
      log: (line: string) => output.push(line),
    });

    assert.equal(exitCode, 1);
    assert.equal(requests, 1);
    assert.ok(output.includes(`HTTP status: ${status}`));
    assert.ok(output.includes('Reactivation endpoint returned a non-success HTTP status.'));
  }
});

test('HTTP 500 and network errors both fail without retrying', async () => {
  let requests = 0;
  const fetchImpl = async () => {
    requests++;
    return mockResponse(500, '{"error":"internal"}');
  };
  const serverError = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl,
    log: () => {},
  });
  assert.equal(serverError, 1);
  assert.equal(requests, 1);

  requests = 0;
  const networkError = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async () => {
      requests++;
      throw new Error('test-cron-secret must never be logged');
    },
    log: (line: string) => assert.equal(line, 'Reactivation request failed before an HTTP response was received.'),
  });
  assert.equal(networkError, 1);
  assert.equal(requests, 1);
});

test('response stream exceptions are logged generically without exposing exception text', async () => {
  const secret = 'test-cron-secret';
  const output: string[] = [];
  const response = new Response('', { status: 200 });
  Object.defineProperty(response, 'body', {
    get() {
      throw new Error(secret);
    },
  });

  const exitCode = await requestReactivationJob({
    secret,
    fetchImpl: async () => response,
    log: (line: string) => output.push(line),
  });

  assert.equal(exitCode, 1);
  assert.ok(output.includes('Response body could not be read.'));
  assert.doesNotMatch(output.join('\n'), /test-cron-secret/);
});

test('HTTP 200 requires a complete successful reactivation summary', async () => {
  for (const body of [
    '{"gymsSucceeded":1}',
    JSON.stringify({ ...JSON.parse(successfulSummary), gymsFailed: 1, gymsSucceeded: 0 }),
    'not-json',
  ]) {
    const result = await requestReactivationJob({
      secret: 'test-cron-secret',
      fetchImpl: async () => mockResponse(200, body),
      log: () => {},
    });
    assert.equal(result, 1, body);
  }

  const unexpectedSuccessStatus = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async () => mockResponse(202, successfulSummary),
    log: () => {},
  });
  assert.equal(unexpectedSuccessStatus, 1);
});

test('response stream and logged body are bounded', async () => {
  const output: string[] = [];
  let pulls = 0;
  let cancelled = false;
  const response = new Response(new ReadableStream({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(1_024).fill(120));
    },
    cancel() {
      cancelled = true;
    },
  }), { status: 200 });
  const exitCode = await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async () => response,
    log: (line: string) => output.push(line),
  });

  assert.equal(exitCode, 1);
  assert.ok(pulls <= MAX_RESPONSE_BODY_BYTES / 1_024 + 2, `read ${pulls} chunks`);
  assert.equal(cancelled, true);
  const bodyLog = output.find(line => line.startsWith('Response body (redacted):'));
  assert.ok(bodyLog);
  assert.ok(bodyLog.length < 2_100);
  assert.match(bodyLog, /\.\.\. \[truncated\]/);
});

test('response cancellation failures are reported without exposing exception text', async () => {
  const secret = 'test-cron-secret';
  const output: string[] = [];
  const response = new Response(new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(MAX_RESPONSE_BODY_BYTES + 1));
    },
    cancel() {
      throw new Error(secret);
    },
  }), { status: 200 });
  const exitCode = await requestReactivationJob({
    secret,
    fetchImpl: async () => response,
    log: (line: string) => output.push(line),
  });

  assert.equal(exitCode, 1);
  assert.ok(output.includes('Response body could not be read.'));
  assert.doesNotMatch(output.join('\n'), /test-cron-secret/);
});

test('response text cannot inject GitHub workflow log commands', async () => {
  const output: string[] = [];
  await requestReactivationJob({
    secret: 'test-cron-secret',
    fetchImpl: async () => mockResponse(429, 'first line\n::add-mask::injected-secret'),
    log: (line: string) => output.push(line),
  });

  const bodyLog = output.find(line => line.startsWith('Response body (redacted):'));
  assert.ok(bodyLog);
  assert.doesNotMatch(bodyLog, /(^|\n)::/);
  assert.ok(bodyLog.includes('\\n: :add-mask: :'));
});

test('missing secret fails before issuing a request', async () => {
  let called = false;
  const output: string[] = [];
  const exitCode = await requestReactivationJob({
    secret: '',
    fetchImpl: async () => {
      called = true;
      return mockResponse(200, successfulSummary);
    },
    log: (line: string) => output.push(line),
  });

  assert.equal(exitCode, 1);
  assert.equal(called, false);
  assert.deepEqual(output, ['INTERNAL_CRON_SECRET is required.']);
});
