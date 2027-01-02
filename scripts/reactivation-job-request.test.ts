import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RESPONSE_BODY_BYTES,
  REQUEST_TIMEOUT_MS,
  REACTIVATION_ENDPOINT,
  requestReactivationJob,
} from './reactivation-job-request.cjs';
import {
  MAX_MEMBER_NOTIFICATION_RESPONSE_BYTES,
  requestInternalJob,
  resolveJobEndpoint,
} from './internal-job-request.cjs';

function mockResponse(status: number, body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

const successfulSummary = JSON.stringify({
  gymsChecked: 1,
  gymsSucceeded: 1,
  gymsFailed: 0,
  totalDispatched: 0,
  totalSkipped: 22,
  totalFailedCycles: 0,
  totalUnresolvedCycles: 0,
  totalWouldDispatch: 0,
  gymsLimited: false,
  candidateLimitedGyms: 0,
});

test('reactivation request targets the required HTTPS custom route with POST auth', async () => {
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

  assert.equal(REACTIVATION_ENDPOINT, 'https://gym3.in/api/internal/jobs/reactivation');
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
  assert.ok(output.includes('Reactivation summary: 1/1 gyms succeeded; 22 skipped.'));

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
  assert.ok(output.includes('Internal job returned a non-success HTTP status.'));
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
    assert.ok(output.includes('Internal job returned a non-success HTTP status.'));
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
    log: (line: string) => assert.equal(line, 'Internal job request failed before an HTTP response was received.'),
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
    JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(successfulSummary)).filter(([key]) => key !== 'totalWouldDispatch'))),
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

test('all internal job kinds resolve to their expected HTTPS endpoint', () => {
  assert.equal(resolveJobEndpoint('reactivation', 'https://ignored.example'), REACTIVATION_ENDPOINT);
  assert.equal(resolveJobEndpoint('member-notifications', 'https://backend.example'), 'https://backend.example/api/internal/jobs/member-notifications');
  assert.equal(resolveJobEndpoint('payment-receipts', 'https://backend.example'), 'https://backend.example/api/internal/jobs/payment-receipts');
  assert.equal(resolveJobEndpoint('member-notifications', 'http://backend.example'), null);
  assert.equal(resolveJobEndpoint('member-notifications', 'https://backend.example/path'), null);
  assert.equal(resolveJobEndpoint('unknown', 'https://backend.example'), null);
});

test('prototype and unknown job kinds fail before making a request', async () => {
  for (const jobKind of ['toString', 'constructor', '__proto__', 'unconfigured-job']) {
    assert.equal(resolveJobEndpoint(jobKind, 'https://backend.example'), null, jobKind);

    let called = false;
    const exitCode = await requestInternalJob({
      jobKind,
      baseUrl: 'https://backend.example',
      secret: 'test-cron-secret',
      fetchImpl: async () => {
        called = true;
        return mockResponse(200, '{}');
      },
      log: () => undefined,
    });

    assert.equal(exitCode, 1, jobKind);
    assert.equal(called, false, `${jobKind} must not reach fetchImpl`);
  }
});

test('notification and receipt jobs accept only complete HTTP 200 summaries', async () => {
  const notificationSummary = {
    gymsChecked: 1,
    failedGyms: 0,
    candidatesLimitedGyms: 0,
    gymsLimited: false,
    results: [{
      gymId: 'gym-1',
      failed: false,
      counts: {
        ...Object.fromEntries(['7-day', '3-day', 'expired', 'pending-dues'].map(kind => [
          kind,
          { sent: 0, skipped: 1, unresolved: 0, failed: 0 },
        ])),
        candidatesLimited: false,
      },
    }],
  };
  const receiptSummary = {
    scanned: 1,
    sent: 1,
    failed: 0,
    unresolved: 0,
    backfilled: 0,
    backfillLimited: false,
  };
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    requests.push({ url: String(url), init });
    const body = requests.length === 1 ? notificationSummary : receiptSummary;
    return mockResponse(200, JSON.stringify(body));
  };

  assert.equal(await requestInternalJob({
    jobKind: 'member-notifications',
    baseUrl: 'https://backend.example',
    secret: 'test-cron-secret',
    fetchImpl,
    log: () => undefined,
  }), 0);
  assert.equal(await requestInternalJob({
    jobKind: 'payment-receipts',
    baseUrl: 'https://backend.example',
    secret: 'test-cron-secret',
    fetchImpl,
    log: () => undefined,
  }), 0);
  assert.deepEqual(requests.map(request => request.url), [
    'https://backend.example/api/internal/jobs/member-notifications',
    'https://backend.example/api/internal/jobs/payment-receipts',
  ]);
  for (const { init } of requests) {
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer test-cron-secret');
  }

  for (const [jobKind, baseUrl, body] of [
    ['member-notifications', 'https://backend.example', { ...notificationSummary, candidatesLimitedGyms: 1 }],
    ['payment-receipts', 'https://backend.example', { ...receiptSummary, unresolved: 1 }],
  ] as const) {
    const exitCode = await requestInternalJob({
      jobKind,
      baseUrl,
      secret: 'test-cron-secret',
      fetchImpl: async () => mockResponse(200, JSON.stringify(body)),
      log: () => undefined,
    });
    assert.equal(exitCode, 1);
  }
});

test('shared helper fails HTTP errors and network failures without retries', async () => {
  for (const status of [302, 401, 403, 429, 500]) {
    let calls = 0;
    const exitCode = await requestInternalJob({
      jobKind: 'payment-receipts',
      baseUrl: 'https://backend.example',
      secret: 'test-cron-secret',
      fetchImpl: async () => {
        calls++;
        return mockResponse(status, 'failure');
      },
      log: () => undefined,
    });
    assert.equal(exitCode, 1, `status ${status}`);
    assert.equal(calls, 1, `status ${status} request count`);
  }

  let calls = 0;
  const networkExitCode = await requestInternalJob({
    jobKind: 'member-notifications',
    baseUrl: 'https://backend.example',
    secret: 'test-cron-secret',
    fetchImpl: async () => {
      calls++;
      throw new Error('test-cron-secret');
    },
    log: () => undefined,
  });
  assert.equal(networkExitCode, 1);
  assert.equal(calls, 1);
});

test('notification responses are bounded and body diagnostics redact the cron secret', async () => {
  const secret = 'test-cron-secret';
  const output: string[] = [];
  let pulls = 0;
  let cancelled = false;
  const response = new Response(new ReadableStream({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(8_192).fill(120));
    },
    cancel() {
      cancelled = true;
    },
  }), {
    status: 429,
    headers: {
      'retry-after': secret,
      server: 'safe-server',
      'x-request-id': 'req-123',
    },
  });
  const exitCode = await requestInternalJob({
    jobKind: 'member-notifications',
    baseUrl: 'https://backend.example',
    secret,
    fetchImpl: async () => response,
    log: (line: string) => output.push(line),
  });

  assert.equal(exitCode, 1);
  assert.ok(pulls <= MAX_MEMBER_NOTIFICATION_RESPONSE_BYTES / 8_192 + 2, `read ${pulls} chunks`);
  assert.equal(cancelled, true);
  assert.doesNotMatch(output.join('\n'), new RegExp(secret));
  assert.ok(output.some(line => line.includes('retry-after: [REDACTED]')));
  const bodyLog = output.find(line => line.startsWith('Response body (redacted):'));
  assert.ok(bodyLog);
  assert.ok(bodyLog.length < 2_100);
});
