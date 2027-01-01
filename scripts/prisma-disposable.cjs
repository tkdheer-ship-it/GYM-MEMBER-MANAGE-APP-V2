const { spawnSync } = require('node:child_process');
const { requireDisposableDatabaseUrl } = require('./require-disposable-database.cjs');

try {
  const safeUrl = requireDisposableDatabaseUrl(process.env);
  const args = process.argv.slice(2);
  if (!args.length) {
    throw new Error('Prisma command arguments are required.');
  }

  const prismaEntry = require.resolve('prisma/build/index.js');
  const env = {
    ...process.env,
    DATABASE_URL: process.env.PHASE1_TEST_DATABASE_URL,
    PHASE1_TEST_DATABASE_URL: process.env.PHASE1_TEST_DATABASE_URL,
  };
  delete env.SHADOW_DATABASE_URL;

  const result = spawnSync(process.execPath, [prismaEntry, ...args], {
    cwd: process.cwd(),
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exit(result.status === null ? 1 : result.status);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Disposable database guard failed.');
  process.exit(1);
}
