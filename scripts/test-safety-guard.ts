/**
 * Production Test Safety Guard
 * 
 * Prevents test, verification, and migration scripts from mutating or polluting
 * the production database.
 * 
 * This guard applies EXCLUSIVELY to test/verification/dev scripts.
 * It is NOT imported into normal runtime application routes, ensuring legitimate
 * production operations (member registration, payments, renewals, reminders) remain unaffected.
 */

export const KNOWN_PROD_HOST_FRAGMENT = 'ep-flat-dawn-b3ds97mz';
export const KNOWN_DEV_HOST_FRAGMENT = 'ep-dry-boat-b30pk4b2';

export interface DatabaseEnvironmentCheck {
  isProduction: boolean;
  isDevelopment: boolean;
  sanitizedHost: string;
  reason?: string;
}

/**
 * Extracts a sanitized hostname from a connection string without exposing
 * credentials, query parameters, or sensitive URL components.
 */
export function getSanitizedHost(url?: string): string {
  const target = url || process.env.DATABASE_URL || '';
  const match = target.match(/@([^/?:]+)/);
  return match ? match[1] : (target ? 'host-present' : 'unconfigured');
}

/**
 * Inspects multiple environment indicators to safely detect production.
 * Does not rely on hostname alone.
 */
export function inspectDatabaseEnvironment(customUrl?: string): DatabaseEnvironmentCheck {
  const sanitizedHost = getSanitizedHost(customUrl);
  
  // 1. Hostname-based checks
  const isKnownProdHost = sanitizedHost.includes(KNOWN_PROD_HOST_FRAGMENT);
  const isKnownDevHost = sanitizedHost.includes(KNOWN_DEV_HOST_FRAGMENT) ||
                         sanitizedHost.includes('localhost') ||
                         sanitizedHost.includes('127.0.0.1');

  // 2. Environment variable markers
  const nodeEnvProd = process.env.NODE_ENV === 'production';
  const explicitProdMarker = 
    process.env.IS_PRODUCTION === 'true' ||
    process.env.APP_ENV === 'production' ||
    process.env.ENVIRONMENT === 'production' ||
    process.env.RENDER === 'true';

  let isProduction = false;
  let reason = '';

  if (isKnownProdHost) {
    isProduction = true;
    reason = `DATABASE_URL points to known production host fragment (${KNOWN_PROD_HOST_FRAGMENT})`;
  } else if (explicitProdMarker) {
    isProduction = true;
    reason = `Explicit production environment marker detected in process.env`;
  } else if (nodeEnvProd && !isKnownDevHost) {
    isProduction = true;
    reason = `NODE_ENV is set to production and host is not a verified development endpoint`;
  }

  const isDevelopment = isKnownDevHost && !isProduction;

  return {
    isProduction,
    isDevelopment,
    sanitizedHost,
    reason
  };
}

/**
 * Asserts that the script is NOT running against a production environment.
 * Must be called by mutating test scripts BEFORE the first write operation.
 * 
 * Throws a descriptive, sanitized error if production is detected.
 */
export function assertSafeForTestMutations(actionDescription: string = 'database test mutation'): void {
  const check = inspectDatabaseEnvironment();

  if (check.isProduction) {
    throw new Error(
      `CRITICAL PRODUCTION TEST SAFETY BLOCK: Refusing to perform ${actionDescription} ` +
      `against PRODUCTION environment. (${check.reason || 'Production environment detected'}). ` +
      `Test member creation, test reminder generation, and test data mutations are strictly ` +
      `forbidden in production to protect real user data integrity.`
    );
  }
}
