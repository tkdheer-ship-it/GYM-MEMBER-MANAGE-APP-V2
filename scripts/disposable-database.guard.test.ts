import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  validateDisposableDatabaseUrl,
  requireDisposableDatabaseUrl,
} = require('./require-disposable-database.cjs');

const safeUrl = 'postgresql://phase1_test_user:test-password@127.0.0.1:5434/gym_phase1_test';

test('accepts the exact disposable database URL', () => {
  assert.match(validateDisposableDatabaseUrl(safeUrl, {
    PHASE1_TEST_DATABASE_URL: safeUrl,
    DATABASE_URL: safeUrl,
  }), /127\.0\.0\.1:5434\/gym_phase1_test/);
});

test('rejects missing PHASE1_TEST_DATABASE_URL', () => {
  assert.throws(
    () => requireDisposableDatabaseUrl({}),
    /PHASE1_TEST_DATABASE_URL is required/,
  );
});

test('rejects DATABASE_URL fallback', () => {
  assert.throws(
    () => requireDisposableDatabaseUrl({ DATABASE_URL: safeUrl }),
    /DATABASE_URL fallback is forbidden/,
  );
});

test('rejects Neon and remote hosts', () => {
  assert.throws(
    () => validateDisposableDatabaseUrl(
      'postgresql://phase1_test_user:test-password@ep-dry-boat-b30pk4b2.neon.tech/gym_phase1_test',
      {},
    ),
    /host must be 127\.0\.0\.1/,
  );
  assert.throws(
    () => validateDisposableDatabaseUrl(
      'postgresql://phase1_test_user:test-password@db.example.com:5434/gym_phase1_test',
      {},
    ),
    /host must be 127\.0\.0\.1/,
  );
});

test('rejects wrong port and wrong database', () => {
  assert.throws(
    () => validateDisposableDatabaseUrl(
      'postgresql://phase1_test_user:test-password@127.0.0.1:5432/gym_phase1_test',
      {},
    ),
    /port must be 5434/,
  );
  assert.throws(
    () => validateDisposableDatabaseUrl(
      'postgresql://phase1_test_user:test-password@127.0.0.1:5434/production',
      {},
    ),
    /database must be gym_phase1_test/,
  );
});

test('requires matching DATABASE_URL override when supplied', () => {
  assert.throws(
    () => validateDisposableDatabaseUrl(safeUrl, {
      PHASE1_TEST_DATABASE_URL: safeUrl,
      DATABASE_URL: 'postgresql://phase1_test_user:test-password@127.0.0.1:5434/production',
    }),
    /must match/,
  );
});
