const REACTIVATION_ENDPOINT =
  'https://gym-member-manage-app-v2.onrender.com/api/internal/jobs/reactivation';
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BODY_BYTES = 8_192;
const MAX_BODY_LOG_LENGTH = 2_000;
const DIAGNOSTIC_HEADERS = [
  'retry-after',
  'server',
  'x-request-id',
  'request-id',
  'x-correlation-id',
  'cf-ray',
  'x-render-request-id',
  'render-request-id',
];

function redactResponseBody(body, secrets = []) {
  let redacted = String(body ?? '');

  for (const secret of secrets) {
    if (secret) redacted = redacted.split(secret).join('[REDACTED]');
  }

  redacted = redacted
    .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
    .replace(
      /(["']?[^"'{}\n]*(?:authorization|token|api[_-]?key|secret|password|private[_-]?key)[^"'{}\n]*["']?\s*:\s*["'])[^"']*(["'])/gi,
      '$1[REDACTED]$2',
    )
    .replace(
      /\b([A-Z0-9_]*(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PRIVATE[_-]?KEY)[A-Z0-9_]*)\s*[:=]\s*(['"]?)[^\s,"'};]+/gi,
      '$1=[REDACTED]',
    )
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk_(?:live|test)_[A-Za-z0-9]+|AKIA[0-9A-Z]{16})\b/g, '[REDACTED]');
  redacted = redacted
    .replace(/[\r\n]+/g, '\\n')
    .replace(/::/g, ': :')
    .replace(/\u001b/g, '');

  if (redacted.length > MAX_BODY_LOG_LENGTH) {
    redacted = `${redacted.slice(0, MAX_BODY_LOG_LENGTH)}... [truncated]`;
  }
  return redacted || '(empty)';
}

async function readBoundedResponseBody(response) {
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let bytesRead = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const remaining = MAX_RESPONSE_BODY_BYTES - bytesRead;
      if (value.byteLength > remaining) {
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        bytesRead += Math.max(remaining, 0);
        truncated = true;
        await reader.cancel();
        break;
      }

      chunks.push(value);
      bytesRead += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const body = Buffer.concat(chunks).toString('utf8');
  return truncated ? `${body}... [truncated]` : body;
}

function isCompleteSuccessfulSummary(body) {
  let summary;
  try {
    summary = JSON.parse(body);
  } catch {
    return false;
  }

  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return false;
  const requiredCounts = [
    'gymsChecked',
    'gymsSucceeded',
    'gymsFailed',
    'totalDispatched',
    'totalSkipped',
  ];
  for (const key of requiredCounts) {
    if (!Number.isSafeInteger(summary[key]) || summary[key] < 0) return false;
  }
  if (summary.gymsSucceeded + summary.gymsFailed !== summary.gymsChecked || summary.gymsFailed !== 0) {
    return false;
  }

  for (const key of ['totalFailedCycles', 'totalUnresolvedCycles', 'candidateLimitedGyms']) {
    if (key in summary && (!Number.isSafeInteger(summary[key]) || summary[key] !== 0)) return false;
  }
  if ('gymsLimited' in summary && summary.gymsLimited !== false) return false;

  return true;
}

function getDiagnosticHeaders(headers, secrets = []) {
  const diagnostics = [];
  for (const name of DIAGNOSTIC_HEADERS) {
    const value = headers.get(name);
    if (value) {
      diagnostics.push(`${name}: ${redactResponseBody(value, secrets).slice(0, 200)}`);
    }
  }
  return diagnostics;
}

async function requestReactivationJob({
  secret,
  fetchImpl = globalThis.fetch,
  log = console.log,
}) {
  if (!secret) {
    log('INTERNAL_CRON_SECRET is required.');
    return 1;
  }

  let response;
  try {
    response = await fetchImpl(REACTIVATION_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    log('Reactivation request failed before an HTTP response was received.');
    return 1;
  }

  let body = '';
  try {
    body = await readBoundedResponseBody(response);
  } catch {
    log('Response body could not be read.');
  }

  log(`HTTP status: ${response.status}`);
  for (const header of getDiagnosticHeaders(response.headers, [secret])) log(header);
  log(`Response body (redacted): ${redactResponseBody(body, [secret])}`);

  if (response.status !== 200) {
    log('Reactivation endpoint returned a non-success HTTP status.');
    return 1;
  }
  if (!isCompleteSuccessfulSummary(body)) {
    log('HTTP 200 response was not a complete successful reactivation summary.');
    return 1;
  }

  log('Reactivation endpoint returned success.');
  return 0;
}

if (require.main === module) {
  requestReactivationJob({ secret: process.env.INTERNAL_CRON_SECRET })
    .then(exitCode => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error('Reactivation request failed unexpectedly.');
      process.exitCode = 1;
    });
}

module.exports = {
  DIAGNOSTIC_HEADERS,
  MAX_RESPONSE_BODY_BYTES,
  REQUEST_TIMEOUT_MS,
  REACTIVATION_ENDPOINT,
  getDiagnosticHeaders,
  isCompleteSuccessfulSummary,
  redactResponseBody,
  readBoundedResponseBody,
  requestReactivationJob,
};
