const {
  MAX_RESPONSE_BODY_BYTES,
  REQUEST_TIMEOUT_MS,
  REACTIVATION_ENDPOINT,
  redactResponseBody,
  readBoundedResponseBody,
  requestInternalJob,
} = require('./internal-job-request.cjs');

function requestReactivationJob(options) {
  return requestInternalJob({ ...options, jobKind: 'reactivation' });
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
  MAX_RESPONSE_BODY_BYTES,
  REQUEST_TIMEOUT_MS,
  REACTIVATION_ENDPOINT,
  redactResponseBody,
  readBoundedResponseBody,
  requestReactivationJob,
};
