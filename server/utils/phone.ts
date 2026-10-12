/**
 * Phone normalization and validation utility for Indian mobile numbers.
 *
 * Rules:
 * - Indian local mobile number must be exactly 10 digits starting with 6, 7, 8, or 9.
 * - Supported input formats include 10-digit local, +91-prefixed, 91-prefixed, and common punctuation:
 *   spaces, hyphens (-), parentheses (()), and plus (+).
 * - If unexpected characters (letters, invalid symbols) are present, returns null.
 * - If foreign country codes or invalid-length strings are passed, returns null.
 * - Output format is canonical E.164: +91XXXXXXXXXX.
 */

/**
 * Normalizes an input string into canonical E.164 format (+91XXXXXXXXXX) if it represents
 * a valid Indian mobile phone number. Returns null if invalid or not an Indian mobile number.
 */
export function normalizeIndianMobile(input: string | null | undefined): string | null {
  if (!input || typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  // 1. Strict formatting character check:
  // Only allow digits, spaces, '-', '(', ')', and '+'
  if (!/^[0-9\s\-()+]+$/.test(trimmed)) {
    return null;
  }

  // 2. Validate '+' placement (at most one '+' allowed, only at the start or immediately after an open paren)
  const plusCount = (trimmed.match(/\+/g) || []).length;
  if (plusCount > 1) {
    return null;
  }
  if (plusCount === 1) {
    if (!/^\s*(\(\s*)?\+/.test(trimmed)) {
      return null;
    }
  }

  // 3. Extract pure digits
  const digits = trimmed.replace(/\D/g, '');

  let localDigits = '';

  if (digits.length === 10) {
    // If a '+' was present with only 10 digits, the country code was omitted or invalid (+XXXXXXXXXX)
    if (plusCount === 1) {
      return null;
    }
    localDigits = digits;
  } else if (digits.length === 12) {
    // For 12 digits, it must start with country code '91'
    if (!digits.startsWith('91')) {
      return null;
    }
    localDigits = digits.slice(2);
  } else {
    // Any other length (e.g. 5, 11, 13, 14, 15) is not a valid Indian mobile number
    return null;
  }

  // 4. Validate Indian mobile local format:
  // Exactly 10 digits, first digit must be 6, 7, 8, or 9
  if (!/^[6-9]\d{9}$/.test(localDigits)) {
    return null;
  }

  return `+91${localDigits}`;
}

/**
 * Returns provider-ready 12-digit Indian phone string without the '+' prefix (e.g. "919876543210").
 * Returns null if the phone is invalid or cannot be normalized to an Indian mobile.
 */
export function toProviderPhoneDigits(input: string | null | undefined): string | null {
  const e164 = normalizeIndianMobile(input);
  if (!e164) {
    return null;
  }
  return e164.slice(1);
}

/**
 * Normalizes and validates Indian mobile and landline contact numbers for gym reception.
 * Supports:
 * - 10-digit mobile numbers (starting with 6, 7, 8, 9)
 * - Indian landline numbers with STD codes (total 10 digits without leading 0, e.g. 11XXXXXXXX, 22XXXXXXXX, 80XXXXXXXX, 522XXXXXXX)
 * - 11-digit numbers with leading trunk prefix '0' (e.g. 011XXXXXXXX, 09876543210)
 * - 12-digit numbers with country code '91' or '+91'
 * - Toll-free numbers starting with 1800 (10 or 11 digits)
 * - Formatting characters: spaces, hyphens (-), parentheses (()), and leading plus (+)
 *
 * Returns canonical E.164 format (+91XXXXXXXXXX or toll-free) or null if invalid.
 */
export function normalizeIndianContactPhone(input: string | null | undefined): string | null {
  if (!input || typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  // Only allow digits, spaces, hyphens, parentheses, and leading plus
  if (!/^[0-9\s\-()+]+$/.test(trimmed)) {
    return null;
  }

  // At most one '+', and must be at the beginning
  const plusCount = (trimmed.match(/\+/g) || []).length;
  if (plusCount > 1) {
    return null;
  }
  if (plusCount === 1 && !/^\s*(\(\s*)?\+/.test(trimmed)) {
    return null;
  }

  // Extract pure digits
  const digits = trimmed.replace(/\D/g, '');

  // Case 1: 12 digits starting with 91 (e.g. +91XXXXXXXXXX or 91XXXXXXXXXX)
  if (digits.length === 12) {
    if (!digits.startsWith('91')) {
      return null;
    }
    const local10 = digits.slice(2);
    // Local 10 digits can be mobile (starts with 6-9) or landline (starts with 1-8)
    if (/^[1-9]\d{9}$/.test(local10)) {
      return `+91${local10}`;
    }
    return null;
  }

  // Case 2: 11 digits
  if (digits.length === 11) {
    // If starting with '0' (trunk prefix): 0 + 10 digits (mobile or landline)
    if (digits.startsWith('0')) {
      const local10 = digits.slice(1);
      if (/^[1-9]\d{9}$/.test(local10)) {
        return `+91${local10}`;
      }
    }
    // If toll-free starting with 1800 (11 digits: 1800XXXXXXX)
    if (digits.startsWith('1800')) {
      return digits;
    }
    return null;
  }

  // Case 3: 10 digits
  if (digits.length === 10) {
    // Cannot have a '+' without country code (+XXXXXXXXXX is invalid)
    if (plusCount === 1) {
      return null;
    }
    // Toll-free starting with 1800
    if (digits.startsWith('1800')) {
      return digits;
    }
    // 10 digits starting with 1-9 (mobile: 6-9, landline STD: 1-8)
    if (/^[1-9]\d{9}$/.test(digits)) {
      return `+91${digits}`;
    }
    return null;
  }

  return null;
}

/**
 * Masks a phone number for privacy in logs and dry-run reports.
 * Example: +919876543299 -> +91 98****3299
 */
export function maskPhoneNumber(phone?: string | null): string {
  if (!phone) return 'None';
  const clean = phone.trim();
  if (clean.length <= 4) return '****';
  const norm = normalizeIndianMobile(clean);
  if (norm && norm.startsWith('+91') && norm.length === 13) {
    return `+91 ${norm.slice(3, 5)}****${norm.slice(-4)}`;
  }
  if (clean.length === 10) {
    return `${clean.slice(0, 2)}****${clean.slice(-4)}`;
  }
  const visibleStart = Math.min(2, Math.floor(clean.length / 3));
  const visibleEnd = Math.min(2, Math.floor(clean.length / 3));
  return `${clean.slice(0, visibleStart)}****${clean.slice(-visibleEnd)}`;
}
