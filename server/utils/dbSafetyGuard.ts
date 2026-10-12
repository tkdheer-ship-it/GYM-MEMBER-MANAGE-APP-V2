// ==========================================
// PHASE A5.27E2: STARTUP DATABASE SAFETY GUARD
// ==========================================

export const PROD_HOST_FRAGMENT = 'ep-flat-dawn-b3ds97mz';
export const DEV_HOST_FRAGMENT = 'ep-dry-boat-b30pk4b2';

/**
 * Validates database environment at server startup.
 * Prevents accidental cross-environment connections between
 * development and production database instances.
 * Never prints or leaks DATABASE_URL.
 */
export function validateDatabaseEnvironment(
  customDbUrl?: string,
  customNodeEnv?: string
): void {
  const dbUrl = customDbUrl ?? (process.env.DATABASE_URL || '');
  const nodeEnv = customNodeEnv ?? (process.env.NODE_ENV || 'development');
  const isProduction = nodeEnv === 'production';

  if (!isProduction && dbUrl.includes(PROD_HOST_FRAGMENT)) {
    console.error('FATAL: Development runtime cannot use production database.');
    process.exit(1);
  }

  if (isProduction && dbUrl.includes(DEV_HOST_FRAGMENT)) {
    console.error('FATAL: Production runtime cannot use development database.');
    process.exit(1);
  }
}
