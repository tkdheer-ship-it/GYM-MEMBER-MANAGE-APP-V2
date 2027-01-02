const REACTIVATION_ENDPOINT = 'https://gym3.in/api/internal/jobs/reactivation';
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BODY_BYTES = 8_192;
const MAX_MEMBER_NOTIFICATION_RESPONSE_BYTES = 65_536;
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
const MEMBER_NOTIFICATION_KINDS = ['7-day', '3-day', 'expired', 'pending-dues'];
const MEMBER_NOTIFICATION_COUNTS = ['sent', 'skipped', 'unresolved', 'failed'];

const JOBS = {
  reactivation: {
    endpoint: REACTIVATION_ENDPOINT,
    maxResponseBytes: MAX_RESPONSE_BODY_BYTES,
    isCompleteSuccess: isCompleteReactivationSummary,
    successLog: summary => `Reactivation summary: ${summary.gymsSucceeded}/${summary.gymsChecked} gyms succeeded; ${summary.totalSkipped} skipped.`,
  },
  'member-notifications': {
    path: '/api/internal/jobs/member-notifications',
    maxResponseBytes: MAX_MEMBER_NOTIFICATION_RESPONSE_BYTES,
    isCompleteSuccess: isCompleteMemberNotificationSummary,
    successLog: summary => `Member notifications completed for ${summary.gymsChecked} gyms.`,
  },
  'payment-receipts': {
    path: '/api/internal/jobs/payment-receipts',
    maxResponseBytes: MAX_RESPONSE_BODY_BYTES,
    isCompleteSuccess: isCompletePaymentReceiptSummary,
    successLog: summary => `Payment receipt recovery completed: ${summary.scanned} scanned, ${summary.sent} sent, ${summary.backfilled} backfilled.`,
  },
};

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
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk_(?:live|test)_[A-Za-z0-9]+|AKIA[0-9A-Z]{16})\b/g, '[REDACTED]')
    .replace(/[\r\n]+/g, '\\n')
    .replace(/::/g, ': :')
    .replace(/\u001b/g, '');

  if (redacted.length > MAX_BODY_LOG_LENGTH) {
    redacted = `${redacted.slice(0, MAX_BODY_LOG_LENGTH)}... [truncated]`;
  }
  return redacted || '(empty)';
}

async function readBoundedResponseBody(response, maxBytes = MAX_RESPONSE_BODY_BYTES) {
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let bytesRead = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const remaining = maxBytes - bytesRead;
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

function parseSummary(body) {
  try {
    const summary = JSON.parse(body);
    return summary && typeof summary === 'object' && !Array.isArray(summary) ? summary : null;
  } catch {
    return null;
  }
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isCompleteReactivationSummary(body) {
  const summary = parseSummary(body);
  if (!summary) return false;
  const requiredCounts = [
    'gymsChecked',
    'gymsSucceeded',
    'gymsFailed',
    'totalDispatched',
    'totalSkipped',
    'totalFailedCycles',
    'totalUnresolvedCycles',
    'totalWouldDispatch',
    'candidateLimitedGyms',
  ];
  if (requiredCounts.some(key => !isNonNegativeSafeInteger(summary[key]))) return false;
  if (summary.gymsSucceeded + summary.gymsFailed !== summary.gymsChecked || summary.gymsFailed !== 0) return false;
  return summary.totalFailedCycles === 0 &&
    summary.totalUnresolvedCycles === 0 &&
    summary.candidateLimitedGyms === 0 &&
    summary.gymsLimited === false;
}

function isCompleteMemberNotificationSummary(body) {
  const summary = parseSummary(body);
  if (!summary ||
      !isNonNegativeSafeInteger(summary.gymsChecked) ||
      !isNonNegativeSafeInteger(summary.failedGyms) ||
      !isNonNegativeSafeInteger(summary.candidatesLimitedGyms) ||
      summary.gymsLimited !== false ||
      summary.failedGyms !== 0 ||
      summary.candidatesLimitedGyms !== 0 ||
      !Array.isArray(summary.results) ||
      summary.results.length !== summary.gymsChecked) return false;

  let failedResults = 0;
  for (const result of summary.results) {
    if (!result || typeof result !== 'object' || typeof result.gymId !== 'string' ||
        typeof result.failed !== 'boolean') return false;
    if (result.failed) {
      failedResults++;
      continue;
    }
    if (!result.counts || typeof result.counts !== 'object' || Array.isArray(result.counts)) return false;
    for (const kind of MEMBER_NOTIFICATION_KINDS) {
      const counts = result.counts[kind];
      if (!counts || typeof counts !== 'object' ||
          MEMBER_NOTIFICATION_COUNTS.some(key => !isNonNegativeSafeInteger(counts[key])) ||
          counts.failed !== 0 || counts.unresolved !== 0) return false;
    }
    if (result.counts.candidatesLimited !== false) return false;
  }
  return failedResults === summary.failedGyms;
}

function isCompletePaymentReceiptSummary(body) {
  const summary = parseSummary(body);
  if (!summary) return false;
  for (const key of ['scanned', 'sent', 'failed', 'unresolved', 'backfilled']) {
    if (!isNonNegativeSafeInteger(summary[key])) return false;
  }
  return summary.failed === 0 && summary.unresolved === 0 && summary.backfillLimited === false;
}

function getJobConfig(jobKind) {
  if (typeof jobKind !== 'string' || !Object.prototype.hasOwnProperty.call(JOBS, jobKind)) return null;
  return JOBS[jobKind];
}

function getDiagnosticHeaders(headers, secrets = []) {
  const diagnostics = [];
  for (const name of DIAGNOSTIC_HEADERS) {
    const value = headers.get(name);
    if (value) diagnostics.push(`${name}: ${redactResponseBody(value, secrets).slice(0, 200)}`);
  }
  return diagnostics;
}

function resolveJobEndpoint(jobKind, baseUrl) {
  const config = getJobConfig(jobKind);
  if (!config) return null;
  if (config.endpoint) return config.endpoint;
  if (!baseUrl) return null;

  try {
    const origin = new URL(baseUrl);
    if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search ||
        origin.hash || origin.username || origin.password) return null;
    return new URL(config.path, origin.origin).toString();
  } catch {
    return null;
  }
}

function successSummary(jobKind, body) {
  return JOBS[jobKind].successLog(parseSummary(body));
}

async function requestInternalJob({
  jobKind,
  baseUrl,
  secret,
  fetchImpl = globalThis.fetch,
  log = console.log,
}) {
  if (!secret) {
    log('INTERNAL_CRON_SECRET is required.');
    return 1;
  }
  const config = getJobConfig(jobKind);
  const endpoint = resolveJobEndpoint(jobKind, baseUrl);
  if (!config || !endpoint) {
    log('Internal job kind or HTTPS backend origin is invalid.');
    return 1;
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    log('Internal job request failed before an HTTP response was received.');
    return 1;
  }

  let body = '';
  try {
    body = await readBoundedResponseBody(response, config.maxResponseBytes);
  } catch {
    log('Response body could not be read.');
  }

  log(`HTTP status: ${response.status}`);
  for (const header of getDiagnosticHeaders(response.headers, [secret])) log(header);

  if (response.status !== 200) {
    log(`Response body (redacted): ${redactResponseBody(body, [secret])}`);
    log('Internal job returned a non-success HTTP status.');
    return 1;
  }
  if (!config.isCompleteSuccess(body)) {
    log(`Response body (redacted): ${redactResponseBody(body, [secret])}`);
    log('HTTP 200 response was not a complete successful job summary.');
    return 1;
  }

  log(successSummary(jobKind, body));
  return 0;
}

if (require.main === module) {
  requestInternalJob({
    jobKind: process.env.INTERNAL_JOB_KIND,
    baseUrl: process.env.BACKEND_BASE_URL,
    secret: process.env.INTERNAL_CRON_SECRET,
  })
    .then(exitCode => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error('Internal job request failed unexpectedly.');
      process.exitCode = 1;
    });
}

module.exports = {
  DIAGNOSTIC_HEADERS,
  JOBS,
  MAX_BODY_LOG_LENGTH,
  MAX_MEMBER_NOTIFICATION_RESPONSE_BYTES,
  MAX_RESPONSE_BODY_BYTES,
  REACTIVATION_ENDPOINT,
  REQUEST_TIMEOUT_MS,
  getDiagnosticHeaders,
  isCompleteMemberNotificationSummary,
  isCompletePaymentReceiptSummary,
  isCompleteReactivationSummary,
  readBoundedResponseBody,
  redactResponseBody,
  requestInternalJob,
  resolveJobEndpoint,
};
