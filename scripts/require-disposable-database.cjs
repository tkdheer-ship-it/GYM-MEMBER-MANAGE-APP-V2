const { URL } = require('node:url');

const REQUIRED_HOST = '127.0.0.1';
const REQUIRED_PORT = '5434';
const REQUIRED_DATABASE = 'gym_phase1_test';
const REQUIRED_USERNAME = 'phase1_test_user';

function validateDisposableDatabaseUrl(value, env = process.env) {
  if (!value) {
    throw new Error('PHASE1_TEST_DATABASE_URL is required; DATABASE_URL fallback is forbidden.');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('PHASE1_TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('Refusing database target: PostgreSQL protocol is required.');
  }
  if (parsed.hostname !== REQUIRED_HOST) {
    throw new Error('Refusing database target: host must be 127.0.0.1.');
  }
  if (parsed.port !== REQUIRED_PORT) {
    throw new Error('Refusing database target: port must be 5434.');
  }
  if (parsed.pathname !== `/${REQUIRED_DATABASE}`) {
    throw new Error('Refusing database target: database must be gym_phase1_test.');
  }
  if (parsed.username !== REQUIRED_USERNAME) {
    throw new Error('Refusing database target: database role must be phase1_test_user.');
  }
  if (!parsed.password) {
    throw new Error('Refusing database target: test database password is missing.');
  }
  if (parsed.hash) {
    throw new Error('Refusing database target: URL fragments are forbidden.');
  }

  const targetOverrideParameters = new Set([
    'host', 'hostaddr', 'port', 'dbname', 'database', 'user', 'username',
    'service', 'servicefile', 'passfile',
  ]);
  for (const parameter of parsed.searchParams.keys()) {
    if (targetOverrideParameters.has(parameter.toLowerCase())) {
      throw new Error('Refusing database target: connection target override parameters are forbidden.');
    }
  }

  if (env.DATABASE_URL && env.DATABASE_URL !== value) {
    throw new Error('PHASE1_TEST_DATABASE_URL and DATABASE_URL must match before Prisma commands run.');
  }

  return `postgresql://${parsed.username}@${parsed.hostname}:${parsed.port}/${parsed.pathname.slice(1)}`;
}

function requireDisposableDatabaseUrl(env = process.env) {
  if (!env.PHASE1_TEST_DATABASE_URL) {
    throw new Error('PHASE1_TEST_DATABASE_URL is required; DATABASE_URL fallback is forbidden.');
  }
  return validateDisposableDatabaseUrl(env.PHASE1_TEST_DATABASE_URL, env);
}

module.exports = {
  validateDisposableDatabaseUrl,
  requireDisposableDatabaseUrl,
};
