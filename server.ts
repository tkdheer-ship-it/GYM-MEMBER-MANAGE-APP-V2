import express, { Request, Response, NextFunction } from 'express';

declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import path from 'path';
import { createServer as createHttpServer } from 'http';
import { PrismaClient, Prisma } from '@prisma/client';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import {
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
  parseMetaWhatsAppStatusWebhook,
} from './server/services/messaging/metaWebhook';
import { processMetaWhatsAppStatusEvents } from './server/services/messaging/metaWebhookProcessor';
import { createManualWhatsAppTestHandler } from './server/services/messaging/manualTestSend';
import { isWhatsAppLiveSendEnabled, isWhatsAppSharedProviderEnabled } from './server/services/messaging/liveSendGate';
import { classifyMetaDeliveryEvidence } from './server/services/messaging/messageDeliveryEvidence';
import { runMemberNotificationEvaluation } from './server/services/messaging/memberNotificationRunner';
import { composeProductionAutomations } from './server/services/messaging/productionComposition';
import { DatabaseJobCoordinator, prismaFencedJobLeaseStore, prismaJobRunHistoryStore, runAcrossGyms } from './server/services/jobs/jobCoordinator';
import { advanceKeysetCursor, readKeysetPage } from './server/services/jobs/keysetPagination';
import { automationJobHttpStatus } from './server/services/jobs/automationJobStatus';
import { createWhatsAppReconciliationRouter } from './server/services/messaging/reconciliationRoutes';
import { calendarDateInZone, expiryStage, expiryIntentKey, expiryIntentBlocks, resolveCurrentExpiryCycle, overdueDisposition, overdueHistoryWindow, recordOverdueReminder, messageCycleIdentity } from './server/services/messaging/notificationScheduling';
import { BUSINESS_TIME_ZONE } from './src/utils/calendarDate';
import { normalizeIndianContactPhone, normalizeIndianMobile } from './server/utils/phone';
import { v2 as cloudinary } from 'cloudinary';

import { validateDatabaseEnvironment } from './server/utils/dbSafetyGuard';
import { dispatchPaymentReceipt, enqueuePaymentReceiptOutbox, recoverPaymentReceiptOutbox } from './server/services/messaging/paymentReceiptService';
import {
  evaluateReactivationRemindersForGym,
  evaluateReactivationForAllEnabledGyms,
  validateInternalCronAuth,
  processReactivationForCycle
} from './server/services/messaging/reactivationService';

// Keep process-level deployment/development configuration authoritative.
// The startup safety guard below still rejects a development process pointed
// at the known production Neon endpoint.
dotenv.config({ override: false });

// ==========================================
// PHASE A5.27E2: STARTUP DATABASE SAFETY GUARD
// ==========================================
validateDatabaseEnvironment();

// Configure Cloudinary persistent image storage
const isCloudinaryConfigured = (): boolean => {
  if (process.env.CLOUDINARY_URL) return true;
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
};

if (process.env.CLOUDINARY_URL) {
  cloudinary.config({
    cloudinary_url: process.env.CLOUDINARY_URL
  });
} else if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Safely extracts and validates an Iron Paradise managed Cloudinary public_id
 * for a specific gymId.
 * Rejects external URLs (e.g. pravatar.cc), third-party URLs, cross-gym assets,
 * or malformed paths with path traversal.
 */
function extractManagedCloudinaryPublicId(url: string | null | undefined, gymId: string): string | null {
  if (!url || typeof url !== 'string' || !url.trim() || !gymId) return null;

  // 1. Must be hosted on Cloudinary
  if (!url.includes('cloudinary.com')) return null;

  // 2. Strict folder prefix: iron_paradise/gym_<gymId>/members/
  const expectedPrefix = `iron_paradise/gym_${gymId}/members/`;
  const prefixIdx = url.indexOf(expectedPrefix);
  if (prefixIdx === -1) {
    // Cross-gym or external Cloudinary asset - REJECT
    return null;
  }

  // 3. Extract path starting from expectedPrefix
  const rawPath = url.substring(prefixIdx);
  // Strip query parameters and fragment
  const pathWithoutQuery = rawPath.split('?')[0].split('#')[0];
  // Strip file extension (.jpg, .jpeg, .png, .webp, etc.)
  const candidatePublicId = pathWithoutQuery.replace(/\.[a-zA-Z0-9]+$/, '');

  // 4. Strict format check: iron_paradise/gym_<gymId>/members/<safe-id>
  const safeRegex = new RegExp(`^iron_paradise/gym_${escapeRegex(gymId)}/members/[a-zA-Z0-9_-]+$`);
  if (!safeRegex.test(candidatePublicId)) {
    return null;
  }

  return candidatePublicId;
}

/**
 * Safely destroys a Cloudinary asset belonging strictly to the authenticated gym.
 * Returns true if destroyed or if asset did not exist, false if rejected or not configured.
 * Never attempts to destroy external URLs, legacy pravatar.cc assets, or cross-gym namespaces.
 */
async function safelyDeleteCloudinaryAsset(publicIdOrUrl: string | null | undefined, gymId: string): Promise<boolean> {
  if (!publicIdOrUrl || typeof publicIdOrUrl !== 'string' || !publicIdOrUrl.trim() || !gymId) {
    return false;
  }

  if (!isCloudinaryConfigured()) {
    return false;
  }

  let targetPublicId: string | null = null;
  const trimmed = publicIdOrUrl.trim();

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    targetPublicId = extractManagedCloudinaryPublicId(trimmed, gymId);
  } else {
    // Direct public_id passed - validate strict namespace match
    const safeRegex = new RegExp(`^iron_paradise/gym_${escapeRegex(gymId)}/members/[a-zA-Z0-9_-]+$`);
    if (safeRegex.test(trimmed)) {
      targetPublicId = trimmed;
    }
  }

  // If null, it is an external URL, legacy image, or untrusted/cross-gym path.
  // Silently ignore or deny safely without invoking Cloudinary deletion.
  if (!targetPublicId) {
    return false;
  }

  try {
    const destroyPromise = cloudinary.uploader.destroy(targetPublicId, {
      resource_type: 'image',
      invalidate: true
    });
    const timeoutPromise = new Promise<{ result: string }>((_, reject) =>
      setTimeout(() => reject(new Error('Cloudinary destroy timeout')), 5000)
    );
    const destroyRes: any = await Promise.race([destroyPromise, timeoutPromise]);
    console.log(`[Cloudinary Cleanup] Destroyed ${targetPublicId}:`, destroyRes);
    return destroyRes?.result === 'ok' || destroyRes?.result === 'not found';
  } catch (error) {
    console.error(`[Cloudinary Cleanup] Failed to destroy ${targetPublicId}:`, error);
    return false;
  }
}

const prisma = new PrismaClient();
const productionAutomations = composeProductionAutomations(prisma);
const databaseJobCoordinator = new DatabaseJobCoordinator(
  prismaFencedJobLeaseStore(prisma), 120_000, 40_000, prismaJobRunHistoryStore(prisma),
);
const PORT = process.env.PORT_OVERRIDE
  ? parseInt(process.env.PORT_OVERRIDE, 10)
  : (process.env.NODE_ENV === 'production'
      ? parseInt(process.env.PORT || '3000', 10)
      : (process.env.PORT && process.env.PORT !== '8080' ? parseInt(process.env.PORT, 10) : 3000));
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  console.error("SESSION_SECRET environment variable is missing.");
  process.exit(1);
}

const OTP_HASH_SECRET = process.env.OTP_HASH_SECRET?.trim();
if (!OTP_HASH_SECRET || OTP_HASH_SECRET.length < 32) {
  console.error("FATAL: OTP_HASH_SECRET environment variable is missing or too weak (minimum 32 characters required).");
  process.exit(1);
}

function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) return resolve(false);
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      resolve(crypto.timingSafeEqual(Buffer.from(key, 'hex'), derivedKey));
    });
  });
}

function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      resolve(salt + ':' + derivedKey.toString('hex'));
    });
  });
}

// ==========================================
// PHASE A5.27B2: PRODUCTION-HARDENED OTP HELPERS
// ==========================================
function getValidatedOtpSecret(): string {
  const secret = process.env.OTP_HASH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('OTP_HASH_SECRET environment variable is missing or too weak (minimum 32 characters required).');
  }
  return secret;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeEmail(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

function hashOtp(userId: string, purpose: string, otp: string): string {
  const secret = getValidatedOtpSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${userId}:${purpose}:${otp}`)
    .digest('hex');
}

function verifyOtpHash(userId: string, purpose: string, inputOtp: string, storedHash: string): boolean {
  if (!inputOtp || !storedHash) return false;
  let calculatedHash: string;
  try {
    calculatedHash = hashOtp(userId, purpose, inputOtp);
  } catch (err) {
    console.error('OTP verification failed: OTP_HASH_SECRET is missing or invalid.');
    return false;
  }
  const storedBuffer = Buffer.from(storedHash, 'hex');
  const calculatedBuffer = Buffer.from(calculatedHash, 'hex');
  if (storedBuffer.length !== calculatedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(storedBuffer, calculatedBuffer);
}

async function sendVerificationEmail(toEmail: string, otp: string, gymName?: string): Promise<void> {
  const normalizedEmail = normalizeEmail(toEmail);
  if (!normalizedEmail) {
    throw new Error('Valid recipient email address is required for sending verification email.');
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || 'Gym Management <onboarding@resend.dev>';
  const tenantName = gymName && gymName.trim() ? gymName.trim() : 'your gym account';
  const subject = gymName && gymName.trim() ? `Verify your email for ${gymName.trim()}` : 'Verify your email address';
  const text = `GYM MANAGEMENT\n\nVERIFY YOUR EMAIL\n\nVerify your email address for:\n${tenantName}\n\nYour verification code is:\n\n${otp}\n\nThis code expires in 10 minutes.\n\nIf you did not create this account, you can ignore this email.`;
  const html = `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F7F7F5; padding: 40px 20px; color: #111827;">
  <div style="max-width: 480px; margin: 0 auto; background-color: #ffffff; border: 1px solid #E5E7EB; padding: 32px; border-radius: 6px;">
    <h1 style="font-size: 20px; font-weight: 700; margin-top: 0; margin-bottom: 4px; color: #111827; letter-spacing: -0.3px;">GYM MANAGEMENT</h1>
    <div style="font-size: 11px; font-family: monospace; letter-spacing: 2px; color: #4B5563; text-transform: uppercase; margin-bottom: 24px;">VERIFY YOUR EMAIL</div>
    <p style="font-size: 14px; line-height: 1.5; color: #374151; margin-bottom: 8px;">Verify your email address for:</p>
    <p style="font-size: 15px; font-weight: 600; color: #111827; margin-top: 0; margin-bottom: 20px;">${escapeHtml(tenantName)}</p>
    <p style="font-size: 14px; line-height: 1.5; color: #374151; margin-bottom: 12px;">Your verification code is:</p>
    <div style="background-color: #F3F4F6; border: 1px solid #E5E7EB; padding: 16px; text-align: center; font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #111827; margin-bottom: 20px; border-radius: 4px;">
      ${otp}
    </div>
    <p style="font-size: 13px; color: #4B5563; margin-bottom: 8px;">This code expires in 10 minutes.</p>
    <p style="font-size: 12px; color: #9CA3AF; margin-top: 24px; border-top: 1px solid #E5E7EB; padding-top: 16px;">If you did not create this account, you can ignore this email.</p>
  </div>
</div>`;

  if (!apiKey) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[Email Mock Dispatch] To: ${normalizedEmail}, Subject: ${subject}`);
    }
    return;
  }

  try {
    // Real OTP delivery must strictly use the user's normalized email address.
    // Never rewrite recipients to test addresses (e.g. delivered@resend.dev, bounced@resend.dev) in normal app flow.
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [normalizedEmail],
        subject,
        text,
        html
      })
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      console.error(`Resend API error (${response.status}): ${errorBody}`);
      throw new Error(`Resend API error (${response.status}): ${errorBody}`);
    }
  } catch (error) {
    console.error('Failed to send verification email via Resend:', error);
    throw error;
  }
}


async function startServer() {
  try {
    await prisma.$connect();
  } catch (error) {
    console.error('Failed to connect to database during startup.');
    process.exit(1);
  }

  const app = express();
  app.set('trust proxy', 1);

  // Security Headers
  app.use(
    helmet({
      contentSecurityPolicy: false,
      xFrameOptions: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      strictTransportSecurity: process.env.NODE_ENV === 'production' ? {
        maxAge: 15552000,
        includeSubDomains: true,
      } : false,
    })
  );
  
  // Meta WhatsApp Webhook endpoints (server-to-server callbacks, no JWT required)
  app.get('/api/webhooks/meta-whatsapp', (req, res) => {
    const mode = (req.query['hub.mode'] || (req.query as any)?.hub?.mode) as string | undefined;
    const verifyToken = (req.query['hub.verify_token'] || (req.query as any)?.hub?.verify_token) as string | undefined;
    const challenge = (req.query['hub.challenge'] || (req.query as any)?.hub?.challenge) as string | undefined;

    const validChallenge = verifyMetaWebhookChallenge(mode, verifyToken, challenge);
    if (validChallenge) {
      return res.status(200).type('text/plain').send(validChallenge);
    }
    return res.status(403).send('Forbidden');
  });

  app.post(
    '/api/webhooks/meta-whatsapp',
    express.raw({ type: 'application/json' }),
    async (req, res) => {
      try {
        console.log('[Meta Webhook] Webhook request received');
        const rawBody = req.body;
        const isBuffer = Buffer.isBuffer(rawBody);
        console.log(`[Meta Webhook] Raw body Buffer: ${isBuffer ? 'YES' : 'NO'}`);

        if (!isBuffer && typeof rawBody !== 'string') {
          return res.status(400).json({ error: 'Expected raw request body' });
        }

        const signatureHeader = (req.headers['x-hub-signature-256'] ||
          req.headers['X-Hub-Signature-256']) as string | undefined;
        const hasSignatureHeader = Boolean(signatureHeader && signatureHeader.trim().length > 0);
        console.log(`[Meta Webhook] Signature header present: ${hasSignatureHeader ? 'YES' : 'NO'}`);

        const hasAppSecret = Boolean(
          process.env.WHATSAPP_APP_SECRET?.trim().replace(/^<|>$/g, '')
        );
        console.log(`[Meta Webhook] App Secret configured: ${hasAppSecret ? 'YES' : 'NO'}`);

        const isValid = verifyMetaWebhookSignature(rawBody, signatureHeader);
        if (!isValid) {
          console.warn('[Meta Webhook] Signature verification failed');
          return res.status(401).json({ error: 'Invalid signature' });
        }
        console.log('[Meta Webhook] Signature verification passed');

        let payload: unknown;
        try {
          const rawString =
            typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
          payload = JSON.parse(rawString);
        } catch {
          return res.status(400).json({ error: 'Invalid JSON payload' });
        }

        const events = parseMetaWhatsAppStatusWebhook(payload);
        const eventCount = events ? events.length : 0;
        console.log(`[Meta Webhook] Parsed delivery-status events: ${eventCount}`);

        if (!events || events.length === 0) {
          return res.status(200).json({ ok: true });
        }

        await processMetaWhatsAppStatusEvents(prisma, events);
        console.log(
          `[Meta Webhook] Successfully processed ${events.length} delivery-status events`
        );
        return res.status(200).json({ ok: true });
      } catch {
        return res.status(500).json({ error: 'Webhook processing error' });
      }
    }
  );

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());

  // Public health endpoint
  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/health/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return res.status(200).json({ status: 'ready', database: 'ok' });
    } catch {
      console.error('[Readiness] Database connectivity check failed');
      return res.status(503).json({ status: 'not_ready' });
    }
  });

  // Rate Limiters
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: 429,
    message: { error: 'Too many login attempts. Please try again later.' },
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json(options.message);
    }
  });

  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 50,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: 429,
    message: { error: 'Too many registration attempts. Please try again later.' },
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json(options.message);
    }
  });

  const otpVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: 429,
    message: { error: 'Too many verification attempts. Please try again later.' },
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json(options.message);
    }
  });

  const otpResendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: 429,
    message: { error: 'Too many OTP resend requests. Please try again later.' },
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json(options.message);
    }
  });

  // Auth endpoints
  app.post('/api/auth/register', registerLimiter, async (req, res) => {
    try {
      const { ownerName, gymName, email, password } = req.body;
      
      if (!ownerName || !gymName || !email || !password) {
        return res.status(400).json({ error: 'All fields are required' });
      }

      const normalizedEmail = normalizeEmail(email);
      if (!normalizedEmail) {
        return res.status(400).json({ error: 'Valid email is required' });
      }

      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        include: { gym: true }
      });

      if (existingUser) {
        if (existingUser.emailVerified) {
          return res.status(409).json({
            code: 'EMAIL_ALREADY_REGISTERED',
            message: 'Email already registered. Please login.'
          });
        }

        // existingUser.emailVerified === false -> Pending unverified account
        const existingVerification = await prisma.emailVerification.findUnique({
          where: {
            userId_purpose: {
              userId: existingUser.id,
              purpose: 'EMAIL_VERIFICATION'
            }
          }
        });

        const COOLDOWN_SECONDS = 60;
        if (existingVerification) {
          const elapsedSeconds = (Date.now() - new Date(existingVerification.lastSentAt).getTime()) / 1000;
          if (elapsedSeconds < COOLDOWN_SECONDS) {
            const retryAfterSeconds = Math.ceil(COOLDOWN_SECONDS - elapsedSeconds);
            return res.status(200).json({
              code: 'EMAIL_VERIFICATION_REQUIRED',
              emailVerificationRequired: true,
              email: existingUser.email,
              message: `Verification code already sent. Please wait ${retryAfterSeconds} seconds before requesting another code.`,
              retryAfterSeconds: retryAfterSeconds
            });
          }
        }

        // Cooldown passed -> generate new OTP and hash in memory
        const rawOtp = generateOtp();
        const hashed = hashOtp(existingUser.id, 'EMAIL_VERIFICATION', rawOtp);
        const targetGymName = existingUser.gym?.name || gymName;

        // Attempt email dispatch FIRST before creating or updating EmailVerification in DB
        try {
          await sendVerificationEmail(existingUser.email, rawOtp, targetGymName);
        } catch (sendErr) {
          return res.status(503).json({
            code: 'VERIFICATION_EMAIL_SEND_FAILED',
            message: 'We could not send the verification email. Please try again.'
          });
        }

        // ONLY after successful provider delivery, record or update EmailVerification in DB
        await prisma.emailVerification.upsert({
          where: {
            userId_purpose: {
              userId: existingUser.id,
              purpose: 'EMAIL_VERIFICATION'
            }
          },
          update: {
            otpHash: hashed,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            attemptCount: 0,
            lastSentAt: new Date()
          },
          create: {
            userId: existingUser.id,
            purpose: 'EMAIL_VERIFICATION',
            otpHash: hashed,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            attemptCount: 0,
            lastSentAt: new Date()
          }
        });

        return res.status(200).json({
          code: 'EMAIL_VERIFICATION_REQUIRED',
          emailVerificationRequired: true,
          email: existingUser.email,
          message: 'Verification code sent to email.'
        });
      }

      // Generate base slug
      let baseSlug = gymName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      if (!baseSlug) baseSlug = 'gym';
      
      let slug = baseSlug;
      let counter = 1;
      while (await prisma.gym.findUnique({ where: { slug } })) {
        slug = `${baseSlug}-${counter}`;
        counter++;
      }

      const passwordHash = await hashPassword(password);

      const standardPlans = [
        { name: 'Monthly', durationMonths: 1 },
        { name: 'Quarterly', durationMonths: 3 },
        { name: 'Half-Yearly', durationMonths: 6 },
        { name: 'Annual', durationMonths: 12 }
      ];

      const rawOtp = generateOtp();

      // Create pending Gym, User (emailVerified=false), and standard plans.
      // Do NOT create EmailVerification record yet until provider confirms delivery.
      const result = await prisma.$transaction(async (tx) => {
        const gym = await tx.gym.create({
          data: {
            name: gymName,
            slug: slug,
            status: 'active'
          }
        });

        const user = await tx.user.create({
          data: {
            name: ownerName,
            email: normalizedEmail,
            passwordHash: passwordHash,
            role: 'admin',
            status: 'active',
            emailVerified: false,
            gymId: gym.id
          }
        });

        for (const plan of standardPlans) {
          await tx.membershipPlan.create({
            data: {
              gymId: gym.id,
              name: plan.name,
              durationMonths: plan.durationMonths,
              price: 0,
              isActive: true
            }
          });
        }
        
        return { gym, user };
      });

      const hashed = hashOtp(result.user.id, 'EMAIL_VERIFICATION', rawOtp);

      // Attempt verification email dispatch FIRST before creating DB record
      try {
        await sendVerificationEmail(result.user.email, rawOtp, result.gym.name);
      } catch (sendErr) {
        return res.status(503).json({
          code: 'VERIFICATION_EMAIL_SEND_FAILED',
          message: 'We could not send the verification email. Please try again.'
        });
      }

      // ONLY IF provider reports successful delivery: create EmailVerification in DB
      await prisma.emailVerification.create({
        data: {
          userId: result.user.id,
          purpose: 'EMAIL_VERIFICATION',
          otpHash: hashed,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
          attemptCount: 0,
          lastSentAt: new Date()
        }
      });

      // Return clean response - NO JWT, NO cookie
      res.status(201).json({
        code: 'EMAIL_VERIFICATION_REQUIRED',
        emailVerificationRequired: true,
        message: 'Verification code sent to email',
        email: result.user.email,
        userId: result.user.id
      });
    } catch (err) {
      console.error('Registration error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  const verifyEmailOtpHandler = async (req: Request, res: Response) => {
    try {
      const { email, userId, otp } = req.body;

      if (!otp || typeof otp !== 'string' || !otp.trim()) {
        return res.status(400).json({
          code: 'INVALID_OTP',
          message: 'Valid 6-digit verification code is required.'
        });
      }

      const cleanOtp = otp.trim();
      if (!/^\d{6}$/.test(cleanOtp)) {
        return res.status(400).json({
          code: 'INVALID_OTP',
          message: 'Verification code must be 6 digits.'
        });
      }

      let user = null;
      if (email && typeof email === 'string') {
        const normalizedEmail = normalizeEmail(email);
        user = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          include: { gym: true }
        });
      } else if (userId && typeof userId === 'string') {
        user = await prisma.user.findUnique({
          where: { id: userId },
          include: { gym: true }
        });
      } else {
        return res.status(400).json({
          code: 'VALIDATION_ERROR',
          message: 'Email is required.'
        });
      }

      if (!user) {
        return res.status(404).json({
          code: 'USER_NOT_FOUND',
          message: 'User not found.'
        });
      }

      if (user.emailVerified) {
        return res.status(400).json({
          code: 'EMAIL_ALREADY_VERIFIED',
          message: 'Email is already verified. Please proceed to login.'
        });
      }

      const verification = await prisma.emailVerification.findUnique({
        where: {
          userId_purpose: {
            userId: user.id,
            purpose: 'EMAIL_VERIFICATION'
          }
        }
      });

      if (!verification) {
        return res.status(400).json({
          code: 'NO_ACTIVE_VERIFICATION',
          message: 'No verification code found. Please request a new code.'
        });
      }

      // Check max attempts
      if (verification.attemptCount >= 5) {
        return res.status(400).json({
          code: 'MAX_ATTEMPTS_EXCEEDED',
          message: 'Too many failed attempts. Please request a new verification code.'
        });
      }

      // Check expiration
      if (new Date() > new Date(verification.expiresAt)) {
        return res.status(400).json({
          code: 'OTP_EXPIRED',
          message: 'Verification code has expired. Please request a new code.'
        });
      }

      // Verify OTP hash
      const isValid = verifyOtpHash(user.id, 'EMAIL_VERIFICATION', cleanOtp, verification.otpHash);
      if (!isValid) {
        const updated = await prisma.emailVerification.update({
          where: { id: verification.id },
          data: { attemptCount: { increment: 1 } }
        });
        const remaining = Math.max(0, 5 - updated.attemptCount);
        return res.status(400).json({
          code: 'INVALID_OTP',
          message: remaining > 0 ? `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.` : 'Too many failed attempts. Please request a new verification code.',
          attemptsRemaining: remaining
        });
      }

      // Valid OTP -> update user, delete verification
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { emailVerified: true }
        });
        await tx.emailVerification.delete({
          where: { id: verification.id }
        });
      });

      if (user.status !== 'active') {
        return res.status(403).json({ error: 'User account is inactive. Please contact support.' });
      }

      if (user.gymId && user.gym && user.gym.status !== 'active') {
        return res.status(403).json({ error: 'Gym account is inactive. Please contact support.' });
      }

      // Issue JWT & session cookie
      const token = jwt.sign({ id: user.id, role: user.role, email: user.email }, SESSION_SECRET, { expiresIn: '1d' });
      const isSecure = req.secure || req.headers['x-forwarded-proto']?.includes('https') || req.hostname.includes('run.app');
      res.cookie('auth_token', token, {
        httpOnly: true,
        secure: isSecure,
        sameSite: isSecure ? 'none' : 'lax',
        maxAge: 24 * 60 * 60 * 1000,
        partitioned: isSecure,
        path: '/'
      });

      return res.status(200).json({
        message: 'Email verified successfully',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          status: user.status,
          emailVerified: true,
          gymId: user.gymId
        },
        gym: user.gym ? {
          id: user.gym.id,
          name: user.gym.name,
          slug: user.gym.slug,
          status: user.gym.status
        } : null
      });
    } catch (err) {
      console.error('Verify email error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  // Canonical verify route & backward-compatible aliases
  app.post('/api/auth/verify-email-otp', otpVerifyLimiter, verifyEmailOtpHandler);
  app.post('/api/auth/verify-email', otpVerifyLimiter, verifyEmailOtpHandler);
  app.post('/api/auth/verify-otp', otpVerifyLimiter, verifyEmailOtpHandler);

  const resendEmailOtpHandler = async (req: Request, res: Response) => {
    try {
      const { email, userId } = req.body;

      let user = null;
      if (email && typeof email === 'string') {
        const normalizedEmail = normalizeEmail(email);
        user = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          include: { gym: true }
        });
      } else if (userId && typeof userId === 'string') {
        user = await prisma.user.findUnique({
          where: { id: userId },
          include: { gym: true }
        });
      } else {
        return res.status(400).json({
          code: 'VALIDATION_ERROR',
          message: 'Email is required.'
        });
      }

      // Anti-enumeration for unknown emails: return generic 200 response
      if (!user) {
        return res.status(200).json({
          message: 'If an unverified account exists for this email, a verification code has been sent.'
        });
      }

      if (user.emailVerified) {
        return res.status(400).json({
          code: 'EMAIL_ALREADY_VERIFIED',
          message: 'Email is already verified. Please login.'
        });
      }

      // Check 60-second cooldown on lastSentAt
      const existing = await prisma.emailVerification.findUnique({
        where: {
          userId_purpose: {
            userId: user.id,
            purpose: 'EMAIL_VERIFICATION'
          }
        }
      });

      const COOLDOWN_SECONDS = 60;
      if (existing) {
        const elapsedSeconds = (Date.now() - new Date(existing.lastSentAt).getTime()) / 1000;
        if (elapsedSeconds < COOLDOWN_SECONDS) {
          const waitSeconds = Math.ceil(COOLDOWN_SECONDS - elapsedSeconds);
          return res.status(429).json({
            code: 'RESEND_COOLDOWN_ACTIVE',
            message: `Please wait ${waitSeconds} seconds before requesting another code.`,
            retryAfterSeconds: waitSeconds
          });
        }
      }

      const rawOtp = generateOtp();
      const hashed = hashOtp(user.id, 'EMAIL_VERIFICATION', rawOtp);

      // Attempt email delivery FIRST before modifying database record
      try {
        await sendVerificationEmail(user.email, rawOtp, user.gym?.name);
      } catch (sendErr) {
        return res.status(503).json({
          code: 'VERIFICATION_EMAIL_SEND_FAILED',
          message: 'We could not send the verification email. Please try again.'
        });
      }

      // ONLY after successful provider delivery: update or create EmailVerification
      await prisma.emailVerification.upsert({
        where: {
          userId_purpose: {
            userId: user.id,
            purpose: 'EMAIL_VERIFICATION'
          }
        },
        update: {
          otpHash: hashed,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
          attemptCount: 0,
          lastSentAt: new Date()
        },
        create: {
          userId: user.id,
          purpose: 'EMAIL_VERIFICATION',
          otpHash: hashed,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          attemptCount: 0,
          lastSentAt: new Date()
        }
      });

      return res.status(200).json({
        message: 'Verification code sent to email',
        email: user.email
      });
    } catch (err) {
      console.error('Resend OTP error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  // Canonical resend route & backward-compatible aliases
  app.post('/api/auth/resend-email-otp', otpResendLimiter, resendEmailOtpHandler);
  app.post('/api/auth/resend-verification-otp', otpResendLimiter, resendEmailOtpHandler);
  app.post('/api/auth/resend-otp', otpResendLimiter, resendEmailOtpHandler);

  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const { email, password } = req.body;
    
    if (!email || !password) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    try {
      const normalizedEmail = normalizeEmail(email);
      const user = await prisma.user.findUnique({ 
        where: { email: normalizedEmail },
        include: { gym: true }
      });
      
      if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      
      if (user.status !== 'active') {
        return res.status(403).json({ error: 'User account is inactive. Please contact support.' });
      }

      const isValid = await verifyPassword(password, user.passwordHash);
      if (!isValid) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      if (!user.emailVerified) {
        return res.status(403).json({
          code: 'EMAIL_VERIFICATION_REQUIRED',
          message: 'Please verify your email address to continue.',
          email: user.email
        });
      }

      if (user.gymId && user.gym && user.gym.status !== 'active') {
        return res.status(403).json({ error: 'Gym account is inactive. Please contact support.' });
      }

      const token = jwt.sign({ id: user.id, role: user.role, email: user.email }, SESSION_SECRET, { expiresIn: '1d' });
      
      const isSecure = req.secure || req.headers['x-forwarded-proto']?.includes('https') || req.hostname.includes('run.app');
      res.cookie('auth_token', token, {
        httpOnly: true,
        secure: isSecure,
        sameSite: isSecure ? 'none' : 'lax',
        maxAge: 24 * 60 * 60 * 1000, // 1 day
        partitioned: isSecure,
        path: '/'
      });
      
      res.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          status: user.status,
          emailVerified: user.emailVerified
        }
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/auth/me', async (req, res) => {
    const token = req.cookies.auth_token;
    if (!token) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    
    try {
      const decoded = jwt.verify(token, SESSION_SECRET) as any;
      const user = await prisma.user.findUnique({ 
        where: { id: decoded.id },
        include: { gym: true }
      });
      if (!user) {
         return res.status(401).json({ error: 'Invalid token' });
      }

      let gymInfo = null;
      if (user.gym) {
        gymInfo = {
          id: user.gym.id,
          name: user.gym.name,
          slug: user.gym.slug,
          phone: user.gym.phone || null,
          status: user.gym.status
        };
      }

      res.json({ 
        user: { 
          id: user.id, 
          name: user.name, 
          email: user.email, 
          role: user.role, 
          status: user.status,
          emailVerified: user.emailVerified,
          gymId: user.gymId
        },
        gym: gymInfo
      });
    } catch (err) {
      res.clearCookie('auth_token');
      res.status(401).json({ error: 'Invalid token' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('auth_token');
    res.json({ success: true });
  });

  const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies.auth_token;
    if (!token) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const decoded = jwt.verify(token, SESSION_SECRET) as any;
      const user = await prisma.user.findUnique({ 
        where: { id: decoded.id },
        include: { gym: true }
      });
      if (!user) return res.status(401).json({ error: 'User not found' });

      if (user.status !== 'active') {
        return res.status(403).json({ error: 'User account is inactive. Please contact support.' });
      }
      
      if (user.gymId && user.gym && user.gym.status !== 'active') {
        return res.status(403).json({ error: 'Gym account is inactive. Please contact support.' });
      }
      
      req.user = user;
      next();
    } catch (err) {
      return res.status(401).json({ error: 'Invalid token' });
    }
  };

  const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    if (req.user.role !== 'super_admin') {
      return res.status(403).json({ error: 'Super Admin access required.' });
    }
    next();
  };

  app.get('/api/super-admin/health', authenticateToken, requireSuperAdmin, (req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/super-admin/gyms/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const gym = await prisma.gym.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              users: true,
              members: true,
              payments: true,
              messages: true,
              reminderConfigs: true
            }
          },
          users: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              status: true,
              createdAt: true
            }
          }
        }
      });

      if (!gym) {
        return res.status(404).json({ error: 'Gym not found.' });
      }

      res.json({ gym });
    } catch (err) {
      console.error('Error fetching super-admin gym details:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.patch('/api/super-admin/gyms/:id/status', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (status !== 'active' && status !== 'inactive') {
        return res.status(400).json({ error: 'Invalid gym status.' });
      }

      const existingGym = await prisma.gym.findUnique({ where: { id } });
      if (!existingGym) {
        return res.status(404).json({ error: 'Gym not found.' });
      }

      if (existingGym.status === status) {
        return res.json({ gym: existingGym });
      }

      const action = status === 'active' ? 'GYM_ACTIVATED' : 'GYM_DEACTIVATED';

      const [gym, auditLog] = await prisma.$transaction([
        prisma.gym.update({
          where: { id },
          data: { status },
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            createdAt: true,
            updatedAt: true
          }
        }),
        prisma.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            actorRole: req.user!.role,
            action,
            targetType: 'Gym',
            targetId: id,
            gymId: id,
            metadata: {
              gymName: existingGym.name,
              previousStatus: existingGym.status,
              newStatus: status
            }
          }
        })
      ]);

      res.json({ gym });
    } catch (err) {
      console.error('Error updating gym status:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/super-admin/gyms/:gymId/admins', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      const { gymId } = req.params;
      const { name, email, password } = req.body;

      if (!name || !email || !password || password.length < 6) {
        return res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) are required.' });
      }

      const existingGym = await prisma.gym.findUnique({ where: { id: gymId } });
      if (!existingGym) {
        return res.status(404).json({ error: 'Gym not found.' });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existingUser) {
        return res.status(409).json({ error: 'Email is already registered.' });
      }

      const passwordHash = await hashPassword(password);

      const user = await prisma.$transaction(async (tx) => {
        const newUser = await tx.user.create({
          data: {
            name,
            email: normalizedEmail,
            passwordHash,
            role: 'admin',
            status: 'active',
            gymId: gymId
          },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            status: true,
            gymId: true
          }
        });

        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            actorRole: req.user!.role,
            action: 'GYM_ADMIN_CREATED',
            targetType: 'User',
            targetId: newUser.id,
            gymId: gymId,
            metadata: {
              adminName: newUser.name,
              gymName: existingGym.name
            }
          }
        });

        return newUser;
      });

      res.status(201).json({ user });
    } catch (err) {
      console.error('Error creating gym admin:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.patch('/api/super-admin/gyms/:gymId/users/:userId/status', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      const { gymId, userId } = req.params;
      const { status } = req.body;

      if (status !== 'active' && status !== 'inactive') {
        return res.status(400).json({ error: 'Invalid user status.' });
      }

      const existingGym = await prisma.gym.findUnique({ where: { id: gymId } });
      if (!existingGym) {
        return res.status(404).json({ error: 'Gym not found.' });
      }

      const existingUser = await prisma.user.findUnique({ where: { id: userId } });
      if (!existingUser || existingUser.gymId !== gymId || existingUser.role !== 'admin') {
        return res.status(404).json({ error: 'Gym admin not found.' });
      }

      if (existingUser.status === status) {
        return res.json({
          user: {
            id: existingUser.id,
            name: existingUser.name,
            email: existingUser.email,
            role: existingUser.role,
            status: existingUser.status,
            gymId: existingUser.gymId
          }
        });
      }

      const action = status === 'active' ? 'GYM_ADMIN_ACTIVATED' : 'GYM_ADMIN_DEACTIVATED';

      const [user, auditLog] = await prisma.$transaction([
        prisma.user.update({
          where: { id: userId },
          data: { status },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            status: true,
            gymId: true
          }
        }),
        prisma.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            actorRole: req.user!.role,
            action,
            targetType: 'User',
            targetId: userId,
            gymId: gymId,
            metadata: {
              adminName: existingUser.name,
              gymName: existingGym.name,
              previousStatus: existingUser.status,
              newStatus: status
            }
          }
        })
      ]);

      res.json({ user });
    } catch (err) {
      console.error('Error updating gym admin status:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/super-admin/audit-logs', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      const { page, pageSize, action, gymId, actorUserId, targetType, search } = req.query;

      const p = parseInt(page as string) || 1;
      const ps = parseInt(pageSize as string) || 20;

      if (p < 1 || ps < 1 || ps > 100) {
        return res.status(400).json({ error: 'Invalid page or pageSize.' });
      }

      const validActions = [
        'GYM_ACTIVATED', 'GYM_DEACTIVATED', 
        'GYM_ADMIN_CREATED', 'GYM_ADMIN_ACTIVATED', 'GYM_ADMIN_DEACTIVATED',
        'OVERDUE_REMINDERS_RECORDED'
      ];

      if (action && !validActions.includes(action as string)) {
        return res.status(400).json({ error: 'Invalid action parameter.' });
      }

      const where: any = {};
      if (action) where.action = action as string;
      if (gymId) where.gymId = gymId as string;
      if (actorUserId) where.actorUserId = actorUserId as string;
      if (targetType) where.targetType = targetType as string;

      if (search) {
        const searchTerm = (search as string).trim();
        where.OR = [
          { action: { contains: searchTerm, mode: 'insensitive' } },
          { targetType: { contains: searchTerm, mode: 'insensitive' } }
        ];
      }

      const [total, auditLogs] = await prisma.$transaction([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (p - 1) * ps,
          take: ps
        })
      ]);

      res.json({
        auditLogs,
        pagination: {
          page: p,
          pageSize: ps,
          total,
          totalPages: Math.ceil(total / ps)
        }
      });
    } catch (err) {
      console.error('Error fetching audit logs:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/super-admin/analytics', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      // Calculate latest 6 calendar months (oldest to newest)
      const [businessYear, businessMonth] = calendarDateInZone(new Date(), BUSINESS_TIME_ZONE).split('-').map(Number);
      const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthKeys: { month: string; label: string }[] = [];

      for (let i = 5; i >= 0; i--) {
        const d = new Date(Date.UTC(businessYear, businessMonth - 1 - i, 1));
        const year = d.getUTCFullYear();
        const monthNum = String(d.getUTCMonth() + 1).padStart(2, '0');
        const monthKey = `${year}-${monthNum}`;
        const label = `${shortMonths[d.getUTCMonth()]} ${year}`;
        monthKeys.push({ month: monthKey, label });
      }

      const oldestMonth = monthKeys[0].month;

      const [
        totalGyms,
        activeGyms,
        inactiveGyms,
        totalMembers,
        completedPaymentsCount,
        completedPaymentsAmountResult,
        recentCompletedPayments
      ] = await prisma.$transaction([
        prisma.gym.count(),
        prisma.gym.count({ where: { status: 'active' } }),
        prisma.gym.count({ where: { status: 'inactive' } }),
        prisma.member.count(),
        prisma.payment.count({ where: { status: 'Completed' } }),
        prisma.payment.aggregate({
          _sum: { amount: true },
          where: { status: 'Completed' }
        }),
        prisma.payment.findMany({
          where: {
            status: 'Completed',
            date: {
              gte: oldestMonth
            }
          },
          select: {
            date: true,
            amount: true
          }
        })
      ]);

      const totalCollectedAmount = completedPaymentsAmountResult._sum.amount || 0;

      const monthMap = new Map<string, { month: string; label: string; amount: number; completedPayments: number }>();
      for (const m of monthKeys) {
        monthMap.set(m.month, {
          month: m.month,
          label: m.label,
          amount: 0,
          completedPayments: 0
        });
      }

      for (const p of recentCompletedPayments) {
        if (!p.date) continue;
        const match = p.date.match(/^(\d{4})-(\d{1,2})/);
        if (match) {
          const key = `${match[1]}-${match[2].padStart(2, '0')}`;
          const entry = monthMap.get(key);
          if (entry) {
            entry.amount += p.amount;
            entry.completedPayments += 1;
          }
        }
      }

      const monthlyRevenue = monthKeys.map(m => monthMap.get(m.month)!);

      res.json({
        gyms: {
          total: totalGyms,
          active: activeGyms,
          inactive: inactiveGyms
        },
        members: {
          total: totalMembers
        },
        payments: {
          completedCount: completedPaymentsCount,
          totalCollectedAmount
        },
        monthlyRevenue
      });
    } catch (err) {
      console.error('Error fetching super-admin analytics:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/super-admin/gyms', authenticateToken, requireSuperAdmin, async (req, res) => {
    try {
      const { page, pageSize, search, status } = req.query;

      let parsedPage: number | undefined;
      let parsedPageSize: number | undefined;

      if (page) {
        parsedPage = parseInt(page as string, 10);
        if (isNaN(parsedPage) || parsedPage < 1) {
          return res.status(400).json({ error: 'Invalid page parameter.' });
        }
      }

      if (pageSize) {
        parsedPageSize = parseInt(pageSize as string, 10);
        if (isNaN(parsedPageSize) || parsedPageSize < 1 || parsedPageSize > 1000) {
          return res.status(400).json({ error: 'Invalid pageSize parameter. Must be between 1 and 100.' });
        }
      }

      if (status && status !== 'active' && status !== 'inactive') {
        return res.status(400).json({ error: 'Invalid status parameter. Must be active or inactive.' });
      }

      const whereClause: any = {};
      if (status) {
        whereClause.status = status;
      }
      
      const searchStr = (search as string)?.trim();
      if (searchStr) {
        whereClause.OR = [
          { name: { contains: searchStr, mode: 'insensitive' } },
          { slug: { contains: searchStr, mode: 'insensitive' } }
        ];
      }

      // Build pagination object
      const isPaginated = parsedPage !== undefined && parsedPageSize !== undefined;
      
      const findManyArgs: any = {
        where: whereClause,
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              users: true,
              members: true,
              payments: true,
              messages: true
            }
          }
        },
        orderBy: {
          createdAt: 'desc'
        }
      };

      if (isPaginated) {
        findManyArgs.skip = (parsedPage! - 1) * parsedPageSize!;
        findManyArgs.take = parsedPageSize!;
      }

      // Execute safely in transaction
      const [gyms, filteredTotal, totalGyms, totalMembers, totalPayments, totalMessages] = await prisma.$transaction([
        prisma.gym.findMany(findManyArgs),
        prisma.gym.count({ where: whereClause }),
        prisma.gym.count(),
        prisma.member.count(),
        prisma.payment.count(),
        prisma.message.count()
      ]);

      const effectivePage = parsedPage || 1;
      const effectivePageSize = parsedPageSize || filteredTotal;

      res.json({ 
        gyms,
        pagination: {
          page: effectivePage,
          pageSize: effectivePageSize,
          total: filteredTotal,
          totalPages: isPaginated ? Math.ceil(filteredTotal / parsedPageSize!) : (filteredTotal > 0 ? 1 : 0)
        },
        summary: {
          totalGyms,
          totalMembers,
          totalPayments,
          totalMessages
        }
      });
    } catch (err) {
      console.error('Error fetching super-admin gyms:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  
function calculateRenewalExpiryDate(baseDateStr: string, planOrMonths: string | number): string {
  const match = baseDateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new Error('Invalid base date format. Expected YYYY-MM-DD');
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10); // 1-12
  const day = parseInt(match[3], 10); // 1-31

  let addedMonths = 0;
  if (typeof planOrMonths === 'number') {
    if (planOrMonths <= 0 || !Number.isInteger(planOrMonths)) {
      throw new Error('Plan duration must be a positive integer');
    }
    addedMonths = planOrMonths;
  } else if (planOrMonths === 'Monthly') addedMonths = 1;
  else if (planOrMonths === 'Quarterly') addedMonths = 3;
  else if (planOrMonths === 'Half-Yearly') addedMonths = 6;
  else if (planOrMonths === 'Annual') addedMonths = 12;
  else throw new Error('Invalid plan. Allowed: Monthly, Quarterly, Half-Yearly, Annual');

  const totalMonths = month - 1 + addedMonths;
  const newYear = year + Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1; // 1-12

  const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  const daysInMonth = [31, isLeapYear(newYear) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDays = daysInMonth[newMonth - 1];

  const newDay = Math.min(day, maxDays);

  return `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`;
}

function calculateCycleStartDate(expiryDateStr: string, months: number, startDateStr?: string): string {
  if (!expiryDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDateStr)) {
    return startDateStr || '1970-01-01';
  }
  const [y, m, d] = expiryDateStr.split('-').map(Number);
  const totalMonths = (y * 12 + (m - 1)) - months;
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1;
  const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  const daysInMonth = [31, isLeapYear(newYear) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const newDay = Math.min(d, daysInMonth[newMonth - 1]);
  const calculatedDate = `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`;
  if (startDateStr && startDateStr > calculatedDate) {
    return startDateStr;
  }
  return calculatedDate;
}

function calculateEffectiveMemberStatus(expiryDateStr: string, currentStatus: string): string {
  const lifecycleStatuses = ['Active', 'Expiring Soon', 'Expired'];
  if (!lifecycleStatuses.includes(currentStatus)) {
    return currentStatus;
  }
  
  const expiryDateMatch = expiryDateStr.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!expiryDateMatch) return currentStatus;
  
  const expiry = new Date(expiryDateMatch[1] + 'T00:00:00Z');
  
  const [year, month, day] = calendarDateInZone(new Date(), BUSINESS_TIME_ZONE).split('-').map(Number);
  const today = new Date(Date.UTC(year, month - 1, day));
  
  const diffDays = Math.round((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  
  if (diffDays < 0) return 'Expired';
  if (diffDays <= 7) return 'Expiring Soon';
  return 'Active';
}

function isValidCalendarDate(d: any): boolean {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [yearStr, monthStr, dayStr] = d.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

function getBusinessTodayString(): string {
  return calendarDateInZone(new Date(), 'Asia/Kolkata');
}

function getGymTimezoneTodayString(timezone: string = process.env.GYM_TIMEZONE || 'Asia/Kolkata'): string {
  return calendarDateInZone(new Date(), timezone);
}

function addCalendarDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + days);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = match[1];
    const monthIndex = parseInt(match[2], 10) - 1;
    const day = parseInt(match[3], 10);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[monthIndex] || match[2];
    return `${day} ${month} ${year}`;
  }
  return dateStr;
}

app.get('/api/members', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const members = await prisma.member.findMany({ 
        where: { gymId: req.user.gymId, archivedAt: null },
        orderBy: { createdAt: 'desc' } 
      });
      
      const normalizedMembers = members.map(m => ({
        ...m,
        name: m.name?.trim() || 'Unknown member',
        status: calculateEffectiveMemberStatus(m.expiry_date, m.status)
      }));
      
      res.json(normalizedMembers);
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch members' });
    }
  });

  app.get('/api/members/archived', authenticateToken, async (req, res) => {
  try {
    if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
    const members = await prisma.member.findMany({
      where: { gymId: req.user.gymId, archivedAt: { not: null } },
      orderBy: { archivedAt: 'desc' }
    });
    const normalizedMembers = members.map(m => ({
      ...m,
      status: calculateEffectiveMemberStatus(m.expiry_date, m.status)
    }));
    return res.json(normalizedMembers);
  } catch (error) {
    console.error('Error fetching archived members:', error);
    return res.status(500).json({ error: 'Failed to fetch archived members' });
  }
});

  app.get('/api/members/:id', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const member = await prisma.member.findUnique({ where: { id: req.params.id } });
      if (!member || member.gymId !== req.user.gymId) return res.status(404).json({ error: 'Member not found' });
      
      const normalizedMember = {
        ...member,
        status: calculateEffectiveMemberStatus(member.expiry_date, member.status)
      };
      
      res.json(normalizedMember);
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch member' });
    }
  });

  app.get('/api/members/:id/payment-summary', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const member = await prisma.member.findUnique({ where: { id: req.params.id } });
      if (!member || member.gymId !== req.user.gymId) return res.status(404).json({ error: 'Member not found' });

      // Fetch cycles for this member, ordered by cycleNumber desc
      const cycles = await prisma.membershipCycle.findMany({
        where: { memberId: member.id, gymId: req.user.gymId },
        orderBy: { cycleNumber: 'desc' }
      });

      // Active / current cycle: prefer ACTIVE, otherwise latest cycle
      const currentCycle = cycles.find(c => c.status === 'ACTIVE') || (cycles.length > 0 ? cycles[0] : null);

      // Latest real payment: prefer latest payment for current cycle, otherwise latest member payment
      let latestPayment: any = null;
      if (currentCycle) {
        latestPayment = await prisma.payment.findFirst({
          where: { cycleId: currentCycle.id, gymId: req.user.gymId },
          orderBy: [
            { createdAt: 'desc' },
            { id: 'desc' }
          ]
        });
      }

      if (!latestPayment) {
        latestPayment = await prisma.payment.findFirst({
          where: { memberId: member.id, gymId: req.user.gymId },
          orderBy: [
            { createdAt: 'desc' },
            { id: 'desc' }
          ]
        });
      }

      res.json({
        hasCycle: !!currentCycle,
        cycleNumber: currentCycle ? currentCycle.cycleNumber : null,
        cycle: currentCycle ? {
          id: currentCycle.id,
          cycleNumber: currentCycle.cycleNumber,
          planName: currentCycle.planName,
          startDate: currentCycle.startDate,
          expiryDate: currentCycle.expiryDate,
          dueDate: currentCycle.dueDate,
          planPrice: currentCycle.planPrice,
          amountPaid: currentCycle.amountPaid,
          balanceDue: currentCycle.balanceDue,
          status: currentCycle.status,
          reconciliationStatus: currentCycle.reconciliationStatus
        } : null,
        membershipFee: currentCycle ? currentCycle.planPrice : null,
        totalPaid: currentCycle ? currentCycle.amountPaid : null,
        pendingAmount: currentCycle ? currentCycle.balanceDue : null,
        lastPayment: latestPayment ? latestPayment.amount : null,
        lastPaymentAmount: latestPayment ? latestPayment.amount : null,
        lastPaymentDate: latestPayment ? latestPayment.date : null,
        paymentMode: latestPayment ? latestPayment.mode : null
      });
    } catch (error) {
      console.error('Failed to fetch payment summary:', error);
      res.status(500).json({ error: 'Failed to fetch payment summary' });
    }
  });

  // Authenticated Member Profile Photo Upload to Cloudinary
  app.post('/api/upload/member-photo', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const { image } = req.body;
      if (!image || typeof image !== 'string') {
        return res.status(400).json({ error: 'Image data is required' });
      }

      // Validate base64 data URI format (JPEG, PNG, WebP)
      const matches = image.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
      if (!matches) {
        return res.status(400).json({ error: 'Invalid image format. Supported formats: JPEG, PNG, WebP' });
      }

      const base64Data = matches[2];
      const buffer = Buffer.from(base64Data, 'base64');
      // Max upload limit 5 MB
      if (buffer.length > 5 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image exceeds maximum 5 MB limit' });
      }

      if (!isCloudinaryConfigured()) {
        return res.status(503).json({
          error: 'Cloudinary storage is not configured. Please set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in environment variables.'
        });
      }

      // Requirement 1: Non-guessable unique public_id with zero PII
      // Format: 'mbr_' + 32-char hex UUID (no name, phone, email, timestamp, or personal data)
      const uniqueAssetId = `mbr_${crypto.randomUUID().replace(/-/g, '')}`;

      const uploadPromise = cloudinary.uploader.upload(image, {
        folder: `iron_paradise/gym_${req.user.gymId}/members`,
        public_id: uniqueAssetId,
        overwrite: false,
        unique_filename: false,
        use_filename: false,
        transformation: [
          { width: 512, height: 512, crop: 'fill', gravity: 'face' },
          { quality: 'auto', fetch_format: 'auto' }
        ],
        resource_type: 'image'
      });
      const timeoutPromise = new Promise<any>((_, reject) =>
        setTimeout(() => reject(new Error('Cloudinary upload timed out')), 15000)
      );
      const uploadResult = await Promise.race([uploadPromise, timeoutPromise]);

      return res.json({
        url: uploadResult.secure_url,
        public_id: uploadResult.public_id,
        width: uploadResult.width,
        height: uploadResult.height,
        format: uploadResult.format
      });
    } catch (error: any) {
      console.error('Cloudinary upload error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to upload image' });
    }
  });

  // Authenticated Member Profile Photo Cleanup / Rollback Endpoint
  app.post('/api/upload/member-photo/cleanup', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const { url, public_id } = req.body;
      const targetIdentifier = url || public_id;

      if (!targetIdentifier || typeof targetIdentifier !== 'string') {
        return res.status(400).json({ error: 'Valid url or public_id is required' });
      }

      // Strict namespace and ownership validation enforced inside safelyDeleteCloudinaryAsset
      const deleted = await safelyDeleteCloudinaryAsset(targetIdentifier, req.user.gymId);
      return res.json({ success: true, deleted });
    } catch (error: any) {
      console.error('Member photo cleanup error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to cleanup image' });
    }
  });

  app.post('/api/members', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      
      const {
        name,
        phone,
        photo_url,
        plan,
        status,
        start_date,
        expiry_date,
        membership_fee,
        dues_enabled,
        amount_paid,
        payment_mode,
        payment_date,
        due_date,
        // Optional explicit WhatsApp consent during member creation
        recordConsent,
        affirmativeConsent,
        whatsappConsentSource
      } = req.body;

      const sendMemberCreateError = async (statusCode: number, errorMsg: string) => {
        if (photo_url && typeof photo_url === 'string') {
          await safelyDeleteCloudinaryAsset(photo_url, req.user.gymId);
        }
        return res.status(statusCode).json({ error: errorMsg });
      };
      const normalizedName = typeof name === 'string' ? name.trim() : '';
      if (!normalizedName || !phone || !plan || !start_date || !expiry_date) {
        return sendMemberCreateError(400, 'Missing required member fields');
      }

      if (!isValidCalendarDate(start_date) || !isValidCalendarDate(expiry_date)) {
        return sendMemberCreateError(400, 'Invalid start_date or expiry_date. Expected format: YYYY-MM-DD');
      }

      // Check if explicit consent is requested upon member creation
      const ALLOWED_CONSENT_SOURCES = ['WALK_IN', 'PAPER_FORM', 'DIGITAL_FORM', 'CUSTOMER_SERVICE'];
      let initialConsentData: {
        whatsappConsentStatus: string;
        whatsappConsentAt: Date | null;
        whatsappConsentSource: string | null;
        whatsappConsentWithdrawnAt: Date | null;
        whatsappConsentPhone: string | null;
      } = {
        whatsappConsentStatus: 'UNVERIFIED',
        whatsappConsentAt: null,
        whatsappConsentSource: null,
        whatsappConsentWithdrawnAt: null,
        whatsappConsentPhone: null
      };

      const wantsConsent = recordConsent === true || req.body.whatsappConsentStatus === 'CONSENTED';
      if (wantsConsent) {
        if (affirmativeConsent !== true) {
          return sendMemberCreateError(400, 'Affirmative confirmation is required to grant WhatsApp consent');
        }
        if (!whatsappConsentSource || !ALLOWED_CONSENT_SOURCES.includes(whatsappConsentSource)) {
          return sendMemberCreateError(400, 'Valid consent source is required (WALK_IN, PAPER_FORM, DIGITAL_FORM, CUSTOMER_SERVICE)');
        }
        const normalizedPhone = normalizeIndianMobile(phone);
        if (!normalizedPhone) {
          return sendMemberCreateError(400, 'Member phone is not a valid 10-digit Indian mobile number eligible for WhatsApp consent');
        }
        initialConsentData = {
          whatsappConsentStatus: 'CONSENTED',
          whatsappConsentAt: new Date(),
          whatsappConsentSource: whatsappConsentSource,
          whatsappConsentWithdrawnAt: null,
          whatsappConsentPhone: normalizedPhone
        };
      }

      let finalDueDate: string | null = null;
      if (due_date !== undefined && due_date !== null && due_date !== '') {
        if (!isValidCalendarDate(due_date)) {
          return sendMemberCreateError(400, 'Invalid due_date. Expected format: YYYY-MM-DD');
        }
        finalDueDate = due_date;
      }

      let calculatedPendingDues = 0;
      let paymentToCreate: { amount: number; mode: string; date: string } | null = null;

      // Check if new billing fields are present
      if (membership_fee !== undefined) {
        // Validate membership_fee: must be non-negative integer
        if (typeof membership_fee !== 'number' || !Number.isInteger(membership_fee) || membership_fee < 0) {
          return sendMemberCreateError(400, 'membership_fee must be a non-negative integer');
        }

        // Validate dues_enabled: must be boolean
        if (typeof dues_enabled !== 'boolean') {
          return sendMemberCreateError(400, 'dues_enabled must be a boolean');
        }

        const ALLOWED_PAYMENT_MODES = ['Cash', 'UPI', 'Card'];

        if (!dues_enabled) {
          // DUES OFF: full fee considered paid, pending_dues = 0, due_date = null
          calculatedPendingDues = 0;
          finalDueDate = null;
          if (amount_paid !== undefined && (typeof amount_paid !== 'number' || !Number.isInteger(amount_paid) || amount_paid < 0 || amount_paid > membership_fee)) {
            return sendMemberCreateError(400, 'Invalid amount_paid');
          }

          if (membership_fee > 0) {
            if (!payment_mode || !ALLOWED_PAYMENT_MODES.includes(payment_mode)) {
              return sendMemberCreateError(400, 'Invalid payment_mode. Allowed: Cash, UPI, Card');
            }
            if (!payment_date || !isValidCalendarDate(payment_date)) {
              return sendMemberCreateError(400, 'Invalid payment_date. Expected format: YYYY-MM-DD');
            }

            paymentToCreate = {
              amount: membership_fee,
              mode: payment_mode,
              date: payment_date
            };
          }
        } else {
          // DUES ON:
          if (typeof amount_paid !== 'number' || !Number.isInteger(amount_paid) || amount_paid < 0) {
            return sendMemberCreateError(400, 'amount_paid must be a non-negative integer');
          }
          if (amount_paid > membership_fee) {
            return sendMemberCreateError(400, 'amount_paid cannot exceed membership_fee');
          }

          calculatedPendingDues = Math.max(0, membership_fee - amount_paid);
          if (calculatedPendingDues === 0) {
            finalDueDate = null;
          }

          if (amount_paid > 0) {
            if (!payment_mode || !ALLOWED_PAYMENT_MODES.includes(payment_mode)) {
              return sendMemberCreateError(400, 'Invalid payment_mode. Allowed: Cash, UPI, Card');
            }
            if (!payment_date || !isValidCalendarDate(payment_date)) {
              return sendMemberCreateError(400, 'Invalid payment_date. Expected format: YYYY-MM-DD');
            }

            paymentToCreate = {
              amount: amount_paid,
              mode: payment_mode,
              date: payment_date
            };
          }
        }
      } else {
        // LEGACY COMPATIBILITY:
        // Client didn't send new billing payload; force pending_dues = 0 and due_date = null and do not create Payment
        calculatedPendingDues = 0;
        finalDueDate = null;
      }

      const newMember = await prisma.$transaction(async (tx) => {
        const member = await tx.member.create({
          data: {
            name: normalizedName,
            phone,
            photo_url: typeof photo_url === 'string' && photo_url.trim() ? photo_url.trim() : '',
            plan,
            status: status || 'Active',
            start_date,
            expiry_date,
            pending_dues: calculatedPendingDues,
            due_date: finalDueDate,
            gymId: req.user.gymId,
            whatsappConsentStatus: initialConsentData.whatsappConsentStatus,
            whatsappConsentAt: initialConsentData.whatsappConsentAt,
            whatsappConsentSource: initialConsentData.whatsappConsentSource,
            whatsappConsentWithdrawnAt: initialConsentData.whatsappConsentWithdrawnAt,
            whatsappConsentPhone: initialConsentData.whatsappConsentPhone
          }
        });

        // Resolve plan details for MembershipCycle #1
        const gymPlans = await tx.membershipPlan.findMany({
          where: { gymId: req.user.gymId }
        });

        const planRecord = gymPlans.find(
          p => p.name.trim().toLowerCase() === plan.trim().toLowerCase()
        );

        const chosenPlanName = planRecord ? planRecord.name : plan.trim();

        // Canonical duration mapping
        const CANONICAL_PLAN_DURATIONS: Record<string, number> = {
          'monthly': 1,
          'quarterly': 3,
          'half-yearly': 6,
          'half yearly': 6,
          'semi-annual': 6,
          'annual': 12,
          'yearly': 12
        };

        let planDurationMonths: number | null = null;
        if (planRecord && typeof planRecord.durationMonths === 'number' && planRecord.durationMonths > 0) {
          planDurationMonths = planRecord.durationMonths;
        } else if (typeof req.body.plan_duration_months === 'number' && req.body.plan_duration_months > 0) {
          planDurationMonths = req.body.plan_duration_months;
        } else {
          const normPlan = plan.trim().toLowerCase();
          if (CANONICAL_PLAN_DURATIONS[normPlan]) {
            planDurationMonths = CANONICAL_PLAN_DURATIONS[normPlan];
          } else if (isValidCalendarDate(start_date) && isValidCalendarDate(expiry_date)) {
            const [sYear, sMonth] = start_date.split('-').map(Number);
            const [eYear, eMonth] = expiry_date.split('-').map(Number);
            const diffMonths = (eYear - sYear) * 12 + (eMonth - sMonth);
            if (diffMonths > 0) {
              planDurationMonths = diffMonths;
            }
          }
        }

        // Plan price at enrollment
        let planPrice = 0;
        if (membership_fee !== undefined) {
          planPrice = membership_fee;
        } else if (planRecord && typeof planRecord.price === 'number') {
          planPrice = planRecord.price;
        }

        // Amount paid and balance due for the cycle
        let cycleAmountPaid = 0;
        if (membership_fee !== undefined) {
          if (!dues_enabled) {
            cycleAmountPaid = membership_fee;
          } else {
            cycleAmountPaid = typeof amount_paid === 'number' ? amount_paid : 0;
          }
        }

        // Reconcile figures:
        // Requires explicit billing fields, exact mathematical balance, and valid duration/price
        const isFiguresReconciled =
          membership_fee !== undefined &&
          (cycleAmountPaid + calculatedPendingDues === planPrice) &&
          (planDurationMonths !== null && planDurationMonths > 0) &&
          planPrice >= 0;

        const reconciliationStatus = isFiguresReconciled ? 'VERIFIED' : 'UNVERIFIED';
        let legacyNotes: string | null = null;
        if (reconciliationStatus !== 'VERIFIED') {
          if (membership_fee === undefined) {
            legacyNotes = 'Legacy enrollment without explicit billing fields';
          } else if (!planDurationMonths || planDurationMonths <= 0) {
            legacyNotes = 'Unresolved plan duration at enrollment';
          } else {
            legacyNotes = 'Billing figures do not reconcile at enrollment';
          }
        }

        // Create MembershipCycle #1
        const cycle = await tx.membershipCycle.create({
          data: {
            gymId: req.user.gymId,
            memberId: member.id,
            cycleNumber: 1,
            planName: chosenPlanName,
            planDurationMonths: planDurationMonths || 1,
            planPrice,
            startDate: start_date,
            expiryDate: expiry_date,
            dueDate: finalDueDate,
            amountPaid: cycleAmountPaid,
            balanceDue: calculatedPendingDues,
            status: 'ACTIVE',
            reconciliationStatus,
            isLegacy: false,
            legacyNotes
          }
        });

        let initialPaymentId: string | null = null;
        // Link initial payment to cycle #1 if payment occurred
        if (paymentToCreate) {
          const createdInitialPayment = await tx.payment.create({
            data: {
              amount: paymentToCreate.amount,
              mode: paymentToCreate.mode,
              date: paymentToCreate.date,
              status: 'Completed',
              receipt_url: null,
              memberId: member.id,
              gymId: req.user.gymId,
              cycleId: cycle.id
            }
          });
          initialPaymentId = createdInitialPayment.id;
          await enqueuePaymentReceiptOutbox(tx, createdInitialPayment.id, req.user.gymId);
        }

        if (wantsConsent && initialConsentData.whatsappConsentStatus === 'CONSENTED') {
          await tx.auditLog.create({
            data: {
              actorUserId: req.user.id,
              actorRole: req.user.role,
              action: 'MEMBER_WHATSAPP_CONSENT_GRANTED',
              targetType: 'Member',
              targetId: member.id,
              gymId: req.user.gymId,
              metadata: {
                previousStatus: 'UNVERIFIED',
                newStatus: 'CONSENTED',
                source: initialConsentData.whatsappConsentSource,
                phone: initialConsentData.whatsappConsentPhone
              }
            }
          });
        }

        return { member, initialPaymentId };
      });

      if (newMember.initialPaymentId && req.user.gymId) {
        dispatchPaymentReceipt({
          paymentId: newMember.initialPaymentId,
          gymId: req.user.gymId
        }).catch(() => {
          console.error('[Payment Receipt Error in member creation].');
        });
      }

      res.status(201).json(newMember.member);
    } catch (error: any) {
      if (req.body?.photo_url && typeof req.body.photo_url === 'string') {
        await safelyDeleteCloudinaryAsset(req.body.photo_url, req.user.gymId);
      }
      res.status(400).json({ error: error?.message || 'Failed to create member' });
    }
  });

  app.put('/api/members/:id', authenticateToken, async (req, res) => {
    let existing: any = null;
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      existing = await prisma.member.findUnique({ where: { id: req.params.id } });
      if (!existing || existing.gymId !== req.user.gymId) {
        if (req.body?.photo_url && typeof req.body.photo_url === 'string') {
          await safelyDeleteCloudinaryAsset(req.body.photo_url, req.user.gymId);
        }
        return res.status(404).json({ error: 'Member not found' });
      }
      
      const { name, phone, photo_url, plan, status, start_date, expiry_date, pending_dues } = req.body;
      
      // Requirement 8: When a member's primary phone changes, invalidate prior consent atomically:
      // set status to UNVERIFIED and clear active consent information.
      const isPhoneChanged = typeof phone === 'string' && phone.trim() !== existing.phone.trim();
      const oldPhotoUrl = existing.photo_url || '';
      const incomingPhotoUrl = photo_url !== undefined ? (typeof photo_url === 'string' ? photo_url.trim() : '') : undefined;
      const isPhotoChanged = incomingPhotoUrl !== undefined && incomingPhotoUrl !== oldPhotoUrl;

      const updatedMember = await prisma.$transaction(async (tx) => {
        const updateData: any = {
          name,
          phone,
          photo_url: incomingPhotoUrl !== undefined ? incomingPhotoUrl : existing.photo_url,
          plan,
          status,
          start_date,
          expiry_date,
          pending_dues
        };

        if (isPhoneChanged) {
          updateData.whatsappConsentStatus = 'UNVERIFIED';
          updateData.whatsappConsentAt = null;
          updateData.whatsappConsentSource = null;
          updateData.whatsappConsentWithdrawnAt = null;
          updateData.whatsappConsentPhone = null;
        }

        const updated = await tx.member.update({
          where: { id: req.params.id },
          data: updateData
        });

        if (isPhoneChanged && existing.whatsappConsentStatus !== 'UNVERIFIED') {
          await tx.auditLog.create({
            data: {
              actorUserId: req.user.id,
              actorRole: req.user.role,
              action: 'MEMBER_WHATSAPP_CONSENT_INVALIDATED_PHONE_CHANGED',
              targetType: 'Member',
              targetId: existing.id,
              gymId: req.user.gymId,
              metadata: {
                previousStatus: existing.whatsappConsentStatus,
                newStatus: 'UNVERIFIED',
                oldPhone: existing.phone,
                newPhone: phone,
                reason: 'Primary phone number changed'
              }
            }
          });
        }

        return updated;
      });

      // Requirement 2 & 3: Only AFTER database update succeeds, delete the OLD Cloudinary asset
      // if it is confirmed to be an Iron Paradise-managed Cloudinary asset for this gym!
      if (isPhotoChanged && oldPhotoUrl) {
        await safelyDeleteCloudinaryAsset(oldPhotoUrl, req.user.gymId);
      }

      res.json(updatedMember);
    } catch (error: any) {
      // If database update fails: delete the newly uploaded Cloudinary asset (if different from existing) so it does not become orphaned.
      if (req.body?.photo_url && typeof req.body.photo_url === 'string' && req.body.photo_url !== existing?.photo_url) {
        await safelyDeleteCloudinaryAsset(req.body.photo_url, req.user.gymId);
      }
      res.status(400).json({ error: error?.message || 'Failed to update member' });
    }
  });

  // Dedicated Member WhatsApp Consent Read Endpoint
  app.get('/api/members/:id/consent', authenticateToken, async (req, res) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }
      const member = await prisma.member.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          name: true,
          phone: true,
          gymId: true,
          whatsappConsentStatus: true,
          whatsappConsentAt: true,
          whatsappConsentSource: true,
          whatsappConsentWithdrawnAt: true,
          whatsappConsentPhone: true
        }
      });

      if (!member || member.gymId !== req.user.gymId) {
        return res.status(404).json({ error: 'Member not found' });
      }

      const normPhone = normalizeIndianMobile(member.phone);
      const isConsentValid = member.whatsappConsentStatus === 'CONSENTED' &&
        Boolean(member.whatsappConsentPhone && normPhone && member.whatsappConsentPhone === normPhone);

      return res.json({
        memberId: member.id,
        name: member.name,
        phone: member.phone,
        normalizedPhone: normPhone,
        whatsappConsentStatus: member.whatsappConsentStatus,
        whatsappConsentAt: member.whatsappConsentAt,
        whatsappConsentSource: member.whatsappConsentSource,
        whatsappConsentWithdrawnAt: member.whatsappConsentWithdrawnAt,
        whatsappConsentPhone: member.whatsappConsentPhone,
        isConsentValid
      });
    } catch (error: any) {
      console.error('Error reading member consent:', error);
      return res.status(500).json({ error: 'Failed to read member consent' });
    }
  });

  // Dedicated Member WhatsApp Consent Update Handler
  const handleMemberConsentUpdate = async (req: Request, res: Response) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      // Role check: Only authorized gym staff (admin or super_admin)
      if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        return res.status(403).json({ error: 'Forbidden. Only gym administrators can update member consent.' });
      }

      const gymId = req.user.gymId;
      const existing = await prisma.member.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          name: true,
          phone: true,
          gymId: true,
          whatsappConsentStatus: true,
          whatsappConsentAt: true,
          whatsappConsentSource: true,
          whatsappConsentWithdrawnAt: true,
          whatsappConsentPhone: true
        }
      });

      if (!existing || existing.gymId !== gymId) {
        return res.status(404).json({ error: 'Member not found' });
      }

      const { status, affirmativeConsent, source } = req.body;
      const ALLOWED_STATUSES = ['CONSENTED', 'OPTED_OUT', 'UNVERIFIED'];
      if (!status || !ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid consent status. Allowed values: CONSENTED, OPTED_OUT, UNVERIFIED' });
      }

      const ALLOWED_SOURCES = ['WALK_IN', 'PAPER_FORM', 'DIGITAL_FORM', 'CUSTOMER_SERVICE'];

      if (status === 'CONSENTED') {
        // 1. Require affirmative confirmation
        if (affirmativeConsent !== true) {
          return res.status(400).json({ error: 'Affirmative confirmation is required to grant WhatsApp consent' });
        }

        // 2. Validate source
        if (!source || !ALLOWED_SOURCES.includes(source)) {
          return res.status(400).json({ error: 'Valid consent source is required (WALK_IN, PAPER_FORM, DIGITAL_FORM, CUSTOMER_SERVICE)' });
        }

        // 3. Normalize member's mobile phone
        const normalizedPhone = normalizeIndianMobile(existing.phone);
        if (!normalizedPhone) {
          return res.status(400).json({ error: 'Member phone is not a valid 10-digit Indian mobile number eligible for WhatsApp' });
        }

        const serverTimestamp = new Date();

        const updated = await prisma.$transaction(async (tx) => {
          const m = await tx.member.update({
            where: { id: existing.id },
            data: {
              whatsappConsentStatus: 'CONSENTED',
              whatsappConsentAt: serverTimestamp,
              whatsappConsentSource: source,
              whatsappConsentWithdrawnAt: null,
              whatsappConsentPhone: normalizedPhone
            }
          });

          await tx.auditLog.create({
            data: {
              actorUserId: req.user.id,
              actorRole: req.user.role,
              action: 'MEMBER_WHATSAPP_CONSENT_GRANTED',
              targetType: 'Member',
              targetId: existing.id,
              gymId,
              metadata: {
                previousStatus: existing.whatsappConsentStatus,
                newStatus: 'CONSENTED',
                source,
                phone: normalizedPhone
              }
            }
          });

          return m;
        });

        return res.json({
          success: true,
          member: updated
        });
      } else if (status === 'OPTED_OUT') {
        const serverTimestamp = new Date();

        const updated = await prisma.$transaction(async (tx) => {
          const m = await tx.member.update({
            where: { id: existing.id },
            data: {
              whatsappConsentStatus: 'OPTED_OUT',
              whatsappConsentWithdrawnAt: serverTimestamp
            }
          });

          await tx.auditLog.create({
            data: {
              actorUserId: req.user.id,
              actorRole: req.user.role,
              action: 'MEMBER_WHATSAPP_CONSENT_WITHDRAWN',
              targetType: 'Member',
              targetId: existing.id,
              gymId,
              metadata: {
                previousStatus: existing.whatsappConsentStatus,
                newStatus: 'OPTED_OUT',
                phone: existing.phone
              }
            }
          });

          return m;
        });

        return res.json({
          success: true,
          member: updated
        });
      } else {
        // status === 'UNVERIFIED'
        const updated = await prisma.$transaction(async (tx) => {
          const m = await tx.member.update({
            where: { id: existing.id },
            data: {
              whatsappConsentStatus: 'UNVERIFIED',
              whatsappConsentAt: null,
              whatsappConsentSource: null,
              whatsappConsentWithdrawnAt: null,
              whatsappConsentPhone: null
            }
          });

          await tx.auditLog.create({
            data: {
              actorUserId: req.user.id,
              actorRole: req.user.role,
              action: 'MEMBER_WHATSAPP_CONSENT_RESET',
              targetType: 'Member',
              targetId: existing.id,
              gymId,
              metadata: {
                previousStatus: existing.whatsappConsentStatus,
                newStatus: 'UNVERIFIED'
              }
            }
          });

          return m;
        });

        return res.json({
          success: true,
          member: updated
        });
      }
    } catch (error: any) {
      console.error('Error updating member consent:', error);
      return res.status(500).json({ error: error?.message || 'Failed to update member consent' });
    }
  };

  app.patch('/api/members/:id/consent', authenticateToken, handleMemberConsentUpdate);
  app.put('/api/members/:id/consent', authenticateToken, handleMemberConsentUpdate);

  app.delete('/api/members/:id', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const existing = await prisma.member.findFirst({
        where: { id: req.params.id, gymId: req.user.gymId }
      });
      if (!existing) return res.status(404).json({ error: 'Member not found' });
      if (existing.archivedAt) {
        return res.json({ success: true, archived: true });
      }
      await prisma.member.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() }
      });
      return res.json({ success: true, archived: true });
    } catch (error) {
      console.error('Error archiving member:', error);
      return res.status(500).json({ error: 'Failed to archive member' });
    }
  });
  app.post('/api/members/:id/restore', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const existing = await prisma.member.findFirst({
        where: { id: req.params.id, gymId: req.user.gymId }
      });
      if (!existing) return res.status(404).json({ error: 'Member not found' });
      if (!existing.archivedAt) {
        return res.json({ success: true, restored: true });
      }
      await prisma.member.update({
        where: { id: existing.id },
        data: { archivedAt: null }
      });
      return res.json({ success: true, restored: true });
    } catch (error) {
      console.error('Error restoring member:', error);
      return res.status(500).json({ error: 'Failed to restore member' });
    }
  });

  function computeRenewalPayloadHash(payload: Record<string, any>): string {
    const normalized = {
      plan: String(payload.plan || '').trim().toLowerCase(),
      membership_fee: Number(payload.membership_fee ?? 0),
      dues_enabled: Boolean(payload.dues_enabled),
      amount_paid: Number(payload.amount_paid ?? 0),
      payment_mode: payload.payment_mode ? String(payload.payment_mode).trim() : null,
      renewal_date: String(payload.renewal_date || '').trim(),
      due_date: payload.due_date ? String(payload.due_date).trim() : null,
      original_expiry_date: payload.original_expiry_date || payload.expected_expiry_date || null,
      original_pending_dues: payload.original_pending_dues !== undefined
        ? Number(payload.original_pending_dues)
        : (payload.expected_pending_dues !== undefined ? Number(payload.expected_pending_dues) : null)
    };
    return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  }

  interface InFlightRenewal {
    idempotencyKey: string;
    payloadHash: string;
    gymId: string;
    memberId: string;
    promise: Promise<any>;
  }

  const activeRenewals = new Map<string, InFlightRenewal>();

  // Minimal, authenticated, gym-scoped read-only renewal eligibility check
  app.get('/api/members/:id/renewal-eligibility', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const memberId = req.params.id;
      const member = await prisma.member.findUnique({
        where: { id: memberId }
      });
      if (!member || member.gymId !== req.user.gymId) {
        return res.status(404).json({ error: 'Member not found' });
      }

      const cycleCount = await prisma.membershipCycle.count({
        where: { memberId: member.id, gymId: req.user.gymId }
      });

      const hasCycles = cycleCount > 0;
      const isLegacy = cycleCount === 0;
      const pendingDues = member.pending_dues;
      const requiresManualReview = isLegacy && pendingDues > 0;
      const eligible = !requiresManualReview;

      let reason: string | null = null;
      if (requiresManualReview) {
        reason = `Manual review required: Member has pre-existing unverified outstanding dues of â‚¹${pendingDues.toLocaleString('en-IN')} from before the MembershipCycle system. Outstanding dues must be reconciled and cleared prior to initiating forward-only cycle renewals.`;
      }

      return res.json({
        memberId: member.id,
        hasCycles,
        cycleCount,
        isLegacy,
        pendingDues,
        eligible,
        requiresManualReview,
        reason
      });
    } catch (error) {
      console.error('Error checking renewal eligibility:', error);
      return res.status(500).json({ error: 'Failed to check renewal eligibility' });
    }
  });

  app.post('/api/members/:id/renew', authenticateToken, async (req, res) => {
    if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });

    const memberId = req.params.id;

    // 1. Require X-Idempotency-Key header as a canonical UUIDv4
    const rawKey = req.headers['x-idempotency-key'] || req.body?.idempotencyKey || req.body?.idempotency_key;
    const idempotencyKey = typeof rawKey === 'string' ? rawKey.trim() : '';
    const UUIDV4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!idempotencyKey || !UUIDV4_REGEX.test(idempotencyKey)) {
      return res.status(400).json({
        error: 'X-Idempotency-Key header is required and must be a valid UUIDv4 string.'
      });
    }

    const currentPayloadHash = computeRenewalPayloadHash(req.body);

    // 2. CHECK SUCCESSFUL REPLAY BEFORE REJECTING A STALE PRECONDITION
    // If this request was already executed, replay the cached receipt immediately.
    try {
      const existingRenewalRequest = await prisma.renewalRequest.findUnique({
        where: { idempotencyKey }
      });

      if (existingRenewalRequest) {
        // Tenant and member authorization check
        if (existingRenewalRequest.gymId !== req.user.gymId || existingRenewalRequest.memberId !== memberId) {
          return res.status(403).json({ error: 'Not authorized to access this renewal record' });
        }

        if (existingRenewalRequest.payloadHash === currentPayloadHash) {
          const replayedPayload = JSON.parse(existingRenewalRequest.responseBody);
          if (replayedPayload?.renewal?.paymentId) {
            dispatchPaymentReceipt({ paymentId: replayedPayload.renewal.paymentId, gymId: req.user.gymId })
              .catch(() => {});
          }
          return res.status(existingRenewalRequest.responseStatus).json({
            ...replayedPayload,
            idempotency_replayed: true
          });
        } else {
          return res.status(409).json({
            error: 'Conflict: Idempotency key already used for a different renewal request.'
          });
        }
      }
    } catch (lookupErr) {
      console.error('Idempotency lookup error:', lookupErr);
    }

    // 3. In-process concurrency handling: await in-flight winner if same key, or reject if different key
    const inFlight = activeRenewals.get(memberId);
    if (inFlight) {
      if (inFlight.idempotencyKey === idempotencyKey) {
        if (inFlight.gymId !== req.user.gymId || inFlight.memberId !== memberId) {
          return res.status(403).json({ error: 'Not authorized to access this renewal record' });
        }
        if (inFlight.payloadHash !== currentPayloadHash) {
          return res.status(409).json({
            error: 'Conflict: Idempotency key already used for a different renewal request.'
          });
        }
        try {
          const winnerResult = await inFlight.promise;
          return res.status(200).json({
            ...winnerResult,
            idempotency_replayed: true
          });
        } catch (inFlightErr: any) {
          if (inFlightErr.statusCode) {
            return res.status(inFlightErr.statusCode).json({ error: inFlightErr.message });
          }
          return res.status(500).json({ error: inFlightErr.message || 'Renewal failed' });
        }
      } else {
        return res.status(409).json({ error: 'Member data changed. Please refresh and try again.' });
      }
    }

    let resolveWinner: (val: any) => void;
    let rejectWinner: (err: any) => void;
    const executionPromise = new Promise<any>((resolve, reject) => {
      resolveWinner = resolve;
      rejectWinner = reject;
    });
    // Prevent unhandled promise rejection if no concurrent request awaits this promise
    executionPromise.catch(() => {});

    activeRenewals.set(memberId, {
      idempotencyKey,
      payloadHash: currentPayloadHash,
      gymId: req.user.gymId,
      memberId,
      promise: executionPromise
    });

    try {
      const {
        plan,
        membership_fee,
        dues_enabled,
        amount_paid,
        payment_mode,
        renewal_date,
        original_expiry_date,
        original_pending_dues,
        expected_expiry_date,
        expected_pending_dues,
        due_date
      } = req.body;

      // 4. Strict Precondition Requirement: original_expiry_date or expected_expiry_date
      const targetOriginalExpiry = original_expiry_date ?? expected_expiry_date;
      if (!targetOriginalExpiry || typeof targetOriginalExpiry !== 'string' || !isValidCalendarDate(targetOriginalExpiry)) {
        return res.status(400).json({
          error: 'original_expiry_date (or expected_expiry_date) is required as a precondition to prevent renewal conflicts.'
        });
      }

      // 5. Validate plan
      const ALLOWED_CANONICAL_PLANS = ['Monthly', 'Quarterly', 'Half-Yearly', 'Annual'];
      const gymPlans = await prisma.membershipPlan.findMany({ where: { gymId: req.user.gymId } });
      const planRecord = gymPlans.find(p => p.name.trim().toLowerCase() === String(plan || '').trim().toLowerCase());

      let planDurationMonths: number | null = null;
      if (planRecord && typeof planRecord.durationMonths === 'number' && planRecord.durationMonths > 0) {
        planDurationMonths = planRecord.durationMonths;
      } else if (ALLOWED_CANONICAL_PLANS.includes(plan)) {
        const norm = plan.trim().toLowerCase();
        const CANONICAL_MAP: Record<string, number> = { 'monthly': 1, 'quarterly': 3, 'half-yearly': 6, 'annual': 12 };
        planDurationMonths = CANONICAL_MAP[norm] ?? null;
      }

      if (!planDurationMonths) {
        return res.status(400).json({ error: 'Invalid plan or unverified plan duration. Allowed: Monthly, Quarterly, Half-Yearly, Annual, or configured gym membership plans.' });
      }

      // 6. Validate membership_fee
      if (typeof membership_fee !== 'number' || !Number.isInteger(membership_fee) || membership_fee < 0) {
        return res.status(400).json({ error: 'membership_fee must be a non-negative integer' });
      }

      // 7. Validate dues_enabled
      if (typeof dues_enabled !== 'boolean') {
        return res.status(400).json({ error: 'dues_enabled must be a boolean' });
      }

      // 8. Validate renewal_date
      if (!renewal_date || !isValidCalendarDate(renewal_date)) {
        return res.status(400).json({ error: 'Invalid renewal_date. Expected format: YYYY-MM-DD' });
      }

      // 9. Validate due_date if provided
      if (due_date !== undefined && due_date !== null && due_date !== '') {
        if (!isValidCalendarDate(due_date)) {
          return res.status(400).json({ error: 'Invalid due_date. Expected format: YYYY-MM-DD' });
        }
      }

      const ALLOWED_PAYMENT_MODES = ['Cash', 'UPI', 'Card'];

      // Execute within ONE Prisma transaction
      const result = await prisma.$transaction(async (tx) => {
        // Read current member state belonging to authenticated gym
        const member = await tx.member.findUnique({
          where: { id: memberId }
        });

        if (!member || member.gymId !== req.user.gymId) {
          const notFoundError: any = new Error('Member not found');
          notFoundError.statusCode = 404;
          throw notFoundError;
        }

        // Optimistic concurrency check against preconditions
        const targetOriginalDues = original_pending_dues ?? expected_pending_dues;

        if (member.expiry_date !== targetOriginalExpiry) {
          const conflictError: any = new Error('Member data changed. Please refresh and try again.');
          conflictError.statusCode = 409;
          throw conflictError;
        }

        if (targetOriginalDues !== undefined && member.pending_dues !== targetOriginalDues) {
          const conflictError: any = new Error('Member data changed. Please refresh and try again.');
          conflictError.statusCode = 409;
          throw conflictError;
        }

        // Check for existing MembershipCycle records for this member and gym
        const existingCycles = await tx.membershipCycle.findMany({
          where: { memberId: member.id, gymId: req.user.gymId },
          orderBy: { cycleNumber: 'desc' }
        });

        const existingPendingDues = member.pending_dues;

        // Legacy member with old dues must be quarantined for manual review
        if (existingCycles.length === 0 && existingPendingDues > 0) {
          const legacyDuesError: any = new Error(
            `Manual review required: Member has pre-existing unverified outstanding dues of â‚¹${existingPendingDues} from before the MembershipCycle system. Outstanding dues must be reconciled and cleared prior to initiating forward-only cycle renewals.`
          );
          legacyDuesError.statusCode = 400;
          throw legacyDuesError;
        }

        // Renewal payment applies strictly to the new membership cycle fee (membership_fee)
        let amountToPay = 0;
        let newCycleBalanceDue = 0;

        if (!dues_enabled) {
          amountToPay = membership_fee;
          newCycleBalanceDue = 0;

          if (amountToPay > 0) {
            if (!payment_mode || !ALLOWED_PAYMENT_MODES.includes(payment_mode)) {
              const err: any = new Error('Invalid payment_mode. Allowed: Cash, UPI, Card');
              err.statusCode = 400;
              throw err;
            }
          }
        } else {
          // DUES ON: Partial or deferred payment toward renewal fee
          if (typeof amount_paid !== 'number' || !Number.isInteger(amount_paid) || amount_paid < 0) {
            const err: any = new Error('amount_paid must be a non-negative integer');
            err.statusCode = 400;
            throw err;
          }

          if (amount_paid > membership_fee) {
            if (existingPendingDues > 0) {
              const mixedPaymentError: any = new Error(
                `Mixed-cycle payment rejected: A single payment of â‚¹${amount_paid} cannot be split between previous cycle dues (â‚¹${existingPendingDues}) and new cycle fees (â‚¹${membership_fee}). Please collect outstanding dues separately prior to renewing, or renew with dues deferred.`
              );
              mixedPaymentError.statusCode = 400;
              throw mixedPaymentError;
            }
            const err: any = new Error(`amount_paid cannot exceed the renewal fee (â‚¹${membership_fee})`);
            err.statusCode = 400;
            throw err;
          }

          amountToPay = amount_paid;
          newCycleBalanceDue = Math.max(0, membership_fee - amount_paid);

          if (amountToPay > 0) {
            if (!payment_mode || !ALLOWED_PAYMENT_MODES.includes(payment_mode)) {
              const err: any = new Error('Invalid payment_mode. Allowed: Cash, UPI, Card');
              err.statusCode = 400;
              throw err;
            }
          }
        }

        // Member pending dues after renewal:
        // Historical cycle dues remain intact and are never cleared during renewal.
        // New total pending dues = existingPendingDues + newCycleBalanceDue
        const newPendingDues = existingPendingDues + newCycleBalanceDue;

        // Determine renewal base date:
        // If current expiry_date > renewal_date: baseDate = current expiry_date (Early renewal preserves remaining days)
        // Otherwise: baseDate = renewal_date
        const baseDate = member.expiry_date > renewal_date ? member.expiry_date : renewal_date;
        const newExpiryDate = calculateRenewalExpiryDate(baseDate, planDurationMonths);

        let newDueDate: string | null = null;
        if (newPendingDues === 0) {
          newDueDate = null;
        } else {
          if (due_date === undefined) {
            newDueDate = member.due_date;
          } else if (due_date === null || due_date === '') {
            newDueDate = null;
          } else {
            newDueDate = due_date;
          }
        }

        let newCycle: any = null;
        let paymentTargetCycleId: string | null = null;

        const cycleStartDate = baseDate;
        const cycleExpiryDate = newExpiryDate;
        const cycleStatus = cycleStartDate > renewal_date ? 'SCHEDULED' : 'ACTIVE';
        const chosenPlanName = planRecord ? planRecord.name : plan.trim();

        if (existingCycles.length > 0) {
          const latestCycle = existingCycles[0];
          const nextCycleNumber = latestCycle.cycleNumber + 1;

          // If old cycle has reached or passed its expiry date by renewal_date, mark it EXPIRED
          if (latestCycle.status === 'ACTIVE' && latestCycle.expiryDate <= renewal_date) {
            await tx.membershipCycle.update({
              where: { id: latestCycle.id },
              data: { status: 'EXPIRED' }
            });
          }

          // Create next MembershipCycle (payment applied strictly to this new cycle)
          newCycle = await tx.membershipCycle.create({
            data: {
              gymId: req.user.gymId,
              memberId: member.id,
              cycleNumber: nextCycleNumber,
              planName: chosenPlanName,
              planDurationMonths: planDurationMonths,
              planPrice: membership_fee,
              startDate: cycleStartDate,
              expiryDate: cycleExpiryDate,
              dueDate: newDueDate,
              amountPaid: amountToPay,
              balanceDue: newCycleBalanceDue,
              status: cycleStatus,
              reconciliationStatus: 'VERIFIED',
              isLegacy: false,
              legacyNotes: null
            }
          });

          if (amountToPay > 0) {
            paymentTargetCycleId = newCycle.id;
          }
        } else {
          // PHASE A4.6C-3A: FORWARD-ONLY LEGACY MEMBER RENEWAL (Zero old dues verified)
          newCycle = await tx.membershipCycle.create({
            data: {
              gymId: req.user.gymId,
              memberId: member.id,
              cycleNumber: 1,
              planName: chosenPlanName,
              planDurationMonths: planDurationMonths,
              planPrice: membership_fee,
              startDate: cycleStartDate,
              expiryDate: cycleExpiryDate,
              dueDate: newDueDate,
              amountPaid: amountToPay,
              balanceDue: newCycleBalanceDue,
              status: cycleStatus,
              reconciliationStatus: 'VERIFIED',
              isLegacy: false,
              legacyNotes: 'First documented MembershipCycle created upon renewal from legacy status'
            }
          });

          if (amountToPay > 0) {
            paymentTargetCycleId = newCycle.id;
          }
        }

        // Optimistic concurrency protection
        const updateResult = await tx.member.updateMany({
          where: {
            id: member.id,
            gymId: req.user.gymId,
            expiry_date: member.expiry_date,
            pending_dues: member.pending_dues
          },
          data: {
            plan,
            expiry_date: newExpiryDate,
            pending_dues: newPendingDues,
            due_date: newDueDate
          }
        });

        if (updateResult.count === 0) {
          const conflictError: any = new Error('Member data changed. Please refresh and try again.');
          conflictError.statusCode = 409;
          throw conflictError;
        }

        // Create completed payment if amountToPay > 0
        let createdPayment: any = null;
        if (amountToPay > 0) {
          createdPayment = await tx.payment.create({
            data: {
              idempotencyKey: idempotencyKey,
              amount: amountToPay,
              mode: payment_mode,
              date: renewal_date,
              status: 'Completed',
              receipt_url: null,
              memberId: member.id,
              gymId: req.user.gymId,
              cycleId: paymentTargetCycleId
            }
          });
          await enqueuePaymentReceiptOutbox(tx, createdPayment.id, req.user.gymId);
        }

        const updatedMember = await tx.member.findUnique({
          where: { id: member.id }
        });

        const responsePayload = {
          member: {
            ...updatedMember,
            status: calculateEffectiveMemberStatus(updatedMember!.expiry_date, updatedMember!.status)
          },
          renewal: {
            previousExpiryDate: member.expiry_date,
            newExpiryDate,
            previousPendingDues: existingPendingDues,
            renewalFee: membership_fee,
            amountPaid: amountToPay,
            pendingDues: newPendingDues,
            cycleId: newCycle ? newCycle.id : null,
            cycleNumber: newCycle ? newCycle.cycleNumber : null,
            paymentId: createdPayment ? createdPayment.id : null
          }
        };

        // Atomically record persistent RenewalRequest
        await tx.renewalRequest.create({
          data: {
            idempotencyKey,
            gymId: req.user.gymId,
            memberId: member.id,
            payloadHash: currentPayloadHash,
            responseStatus: 200,
            responseBody: JSON.stringify(responsePayload),
            cycleId: newCycle ? newCycle.id : null,
            paymentId: createdPayment ? createdPayment.id : null
          }
        });

        return responsePayload;
      });

      resolveWinner!(result);

      if (result?.renewal?.paymentId && req.user.gymId) {
        dispatchPaymentReceipt({
          paymentId: result.renewal.paymentId,
          gymId: req.user.gymId
        }).catch(() => {
          console.error('[Payment Receipt Error in renewal].');
        });
      }

      res.status(200).json(result);
    } catch (error: any) {
      rejectWinner!(error);

      // Multi-process race handling: Poll for winner if idempotency conflict occurred
      if (idempotencyKey) {
        for (let attempt = 0; attempt < 10; attempt++) {
          try {
            const raceWinner = await prisma.renewalRequest.findUnique({
              where: { idempotencyKey }
            });

            if (raceWinner) {
              if (raceWinner.gymId !== req.user.gymId || raceWinner.memberId !== memberId) {
                return res.status(403).json({ error: 'Not authorized to access this renewal record' });
              }

              if (raceWinner.payloadHash === currentPayloadHash) {
                return res.status(raceWinner.responseStatus).json({
                  ...JSON.parse(raceWinner.responseBody),
                  idempotency_replayed: true
                });
              } else {
                return res.status(409).json({
                  error: 'Conflict: Idempotency key already used for a different renewal request.'
                });
              }
            }
          } catch (pollErr) {
            // Ignore polling errors during race resolution
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }

      if (error.code === 'P2002') {
        return res.status(409).json({ error: 'Member data changed. Please refresh and try again.' });
      }
      if (error.statusCode) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('Renewal error:', error);
      res.status(500).json({ error: error.message || 'Failed to renew membership' });
    } finally {
      activeRenewals.delete(memberId);
    }
  });

  
  
  app.get('/api/payments', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      
      const payments = await prisma.payment.findMany({
        where: { gymId: req.user.gymId },
        orderBy: [
          { createdAt: 'desc' },
          { id: 'desc' }
        ],
        include: {
          member: {
            select: {
              id: true,
              name: true,
              phone: true,
              photo_url: true,
              plan: true,
              pending_dues: true,
              due_date: true
            }
          },
          cycle: {
            include: {
              payments: {
                select: {
                  id: true,
                  amount: true,
                  date: true,
                  createdAt: true
                },
                orderBy: {
                  createdAt: 'asc'
                }
              }
            }
          }
        }
      });
      
      const formatted = payments.map(p => ({
        ...p,
        member: p.member ? { ...p.member, name: p.member.name?.trim() || 'Unknown member' } : null,
        member_id: p.memberId // Frontend mapping compatibility
      }));
      
      res.json(formatted);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Failed to fetch payments' });
    }
  });

  const handleRecordPayment = async (req: any, res: any) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      
      const targetMemberId = req.params.id || req.body.member_id || req.body.memberId;
      const { amount, mode, date, status, receipt_url, cycleId, cycle_id } = req.body;
      const specifiedCycleId = cycleId || cycle_id;
      
      if (!targetMemberId || amount === undefined || !mode || !date || !status) {
        return res.status(400).json({ error: 'Missing required fields' });
      }

      const ALLOWED_PAYMENT_MODES = ['Cash', 'UPI', 'Card'];
      if (!ALLOWED_PAYMENT_MODES.includes(mode)) {
        return res.status(400).json({ error: 'Invalid payment mode. Allowed: Cash, UPI, Card' });
      }

      const ALLOWED_PAYMENT_STATUSES = ['Completed', 'Pending', 'Failed'];
      if (!ALLOWED_PAYMENT_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid payment status. Allowed: Completed, Pending, Failed' });
      }

      if (!isValidCalendarDate(date)) {
        return res.status(400).json({ error: 'Invalid payment date. Expected format: YYYY-MM-DD' });
      }
      
      const parsedAmount = Number(amount);
      if (isNaN(parsedAmount) || !Number.isInteger(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: 'Invalid amount. Must be a positive integer.' });
      }

      // Extract and validate X-Idempotency-Key strictly from HTTP headers (do not accept body-only substitute)
      const rawHeader = req.headers['x-idempotency-key'];
      const rawKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      const idempotencyKey = typeof rawKey === 'string' && rawKey.trim().length > 0 ? rawKey.trim() : null;

      if (!idempotencyKey) {
        return res.status(400).json({ error: 'X-Idempotency-Key header is required for payment requests.' });
      }

      // Enforce canonical UUID version 4 (matches frontend crypto.randomUUID())
      const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!UUID_V4_REGEX.test(idempotencyKey)) {
        return res.status(400).json({ error: 'Invalid X-Idempotency-Key format. Must be a valid UUIDv4.' });
      }

      // Check for existing payment with this idempotencyKey before balance mutations
      const existingPayment = await prisma.payment.findUnique({
        where: { idempotencyKey }
      });

      if (existingPayment) {
        const matchesGym = existingPayment.gymId === req.user.gymId;
        const matchesMember = existingPayment.memberId === targetMemberId;
        const matchesAmount = existingPayment.amount === parsedAmount;
        const matchesMode = existingPayment.mode === mode;
        const matchesDate = existingPayment.date === date;
        const matchesStatus = existingPayment.status === status;

        let matchesCycle = false;
        if (specifiedCycleId) {
          matchesCycle = existingPayment.cycleId === specifiedCycleId;
        } else {
          // A retry without an explicit cycleId must match the cycle actually selected by the original payment
          if (!existingPayment.cycleId) {
            matchesCycle = true;
          } else {
            const cycle = await prisma.membershipCycle.findFirst({
              where: { id: existingPayment.cycleId, memberId: targetMemberId, gymId: req.user.gymId }
            });
            matchesCycle = !!cycle;
          }
        }

        if (matchesGym && matchesMember && matchesAmount && matchesMode && matchesDate && matchesStatus && matchesCycle) {
          if (existingPayment.status === 'Completed') {
            dispatchPaymentReceipt({ paymentId: existingPayment.id, gymId: req.user.gymId }).catch(() => {});
          }
          return res.status(200).json({
            ...existingPayment,
            member_id: existingPayment.memberId,
            idempotency_replayed: true
          });
        } else {
          return res.status(409).json({
            error: 'Conflict: Idempotency key already used for a different payment request.'
          });
        }
      }

      // Execute within ONE Prisma transaction
      const newPayment = await prisma.$transaction(async (tx) => {
        // Cross-tenant protection: verify member exists and belongs to authenticated gym
        const member = await tx.member.findUnique({
          where: { id: targetMemberId }
        });
        
        if (!member || member.gymId !== req.user.gymId) {
          const notFoundError: any = new Error('Member not found in your gym');
          notFoundError.statusCode = 404;
          throw notFoundError;
        }

        if (member.pending_dues <= 0 && status === 'Completed') {
          const noDuesError: any = new Error('Member has no outstanding dues to pay.');
          noDuesError.statusCode = 400;
          throw noDuesError;
        }

        if (parsedAmount > member.pending_dues && status === 'Completed') {
          const excessiveError: any = new Error(`Payment amount (â‚¹${parsedAmount}) exceeds member outstanding dues (â‚¹${member.pending_dues}).`);
          excessiveError.statusCode = 400;
          throw excessiveError;
        }

        // Check for existing MembershipCycle records for this member
        const memberCycles = await tx.membershipCycle.findMany({
          where: { memberId: targetMemberId, gymId: req.user.gymId },
          orderBy: { cycleNumber: 'desc' }
        });

        let targetCycle: any = null;

        if (memberCycles.length > 0 && status === 'Completed') {
          // Member is cycle-aware
          const unpaidCycles = memberCycles.filter(c => c.balanceDue > 0);

          if (specifiedCycleId) {
            targetCycle = memberCycles.find(c => c.id === specifiedCycleId);
            if (!targetCycle) {
              const err: any = new Error('Specified membership cycle does not belong to this member.');
              err.statusCode = 400;
              throw err;
            }
          } else {
            if (unpaidCycles.length === 1) {
              targetCycle = unpaidCycles[0];
            } else if (unpaidCycles.length > 1) {
              const ambError: any = new Error(
                'Manual review required: Member has multiple outstanding membership cycles with unpaid dues. Standalone payment allocation is ambiguous.'
              );
              ambError.statusCode = 400;
              throw ambError;
            } else {
              const discError: any = new Error(
                'Manual review required: Member dues do not reconcile with membership cycle balances.'
              );
              discError.statusCode = 400;
              throw discError;
            }
          }

          // Verify financial records of target cycle
          if (targetCycle.reconciliationStatus !== 'VERIFIED') {
            const unverifiedError: any = new Error(
              'Manual review required: Target membership cycle has unverified financial records.'
            );
            unverifiedError.statusCode = 400;
            throw unverifiedError;
          }

          if (parsedAmount > targetCycle.balanceDue) {
            const err: any = new Error(
              `Payment amount (â‚¹${parsedAmount}) exceeds cycle balance due (â‚¹${targetCycle.balanceDue}).`
            );
            err.statusCode = 400;
            throw err;
          }

          // Optimistically update cycle balance
          const updateCycleResult = await tx.membershipCycle.updateMany({
            where: {
              id: targetCycle.id,
              balanceDue: targetCycle.balanceDue
            },
            data: {
              amountPaid: targetCycle.amountPaid + parsedAmount,
              balanceDue: targetCycle.balanceDue - parsedAmount
            }
          });

          if (updateCycleResult.count === 0) {
            const conflictError: any = new Error('Cycle dues data changed. Please refresh and try again.');
            conflictError.statusCode = 409;
            throw conflictError;
          }
        }

        // Optimistically update member pending_dues
        if (status === 'Completed') {
          const newPendingDues = Math.max(0, member.pending_dues - parsedAmount);
          const updateData: { pending_dues: number; due_date?: string | null } = {
            pending_dues: newPendingDues
          };
          if (newPendingDues === 0) {
            updateData.due_date = null;
          }

          const updateMemberResult = await tx.member.updateMany({
            where: {
              id: targetMemberId,
              pending_dues: member.pending_dues
            },
            data: updateData
          });

          if (updateMemberResult.count === 0) {
            const conflictError: any = new Error('Member dues data changed. Please refresh and try again.');
            conflictError.statusCode = 409;
            throw conflictError;
          }
        }

        // Create the actual Payment record with idempotencyKey
        const payment = await tx.payment.create({
          data: {
            idempotencyKey,
            amount: parsedAmount,
            mode,
            date,
            status,
            receipt_url: receipt_url || null,
            memberId: targetMemberId,
            gymId: req.user.gymId,
            cycleId: targetCycle ? targetCycle.id : null
          }
        });
        if (payment.status === 'Completed') {
          await enqueuePaymentReceiptOutbox(tx, payment.id, req.user.gymId);
        }

        return payment;
      });
      
      if (newPayment?.id && req.user.gymId) {
        dispatchPaymentReceipt({
          paymentId: newPayment.id,
          gymId: req.user.gymId
        }).catch(() => {
          console.error('[Payment Receipt Error in record payment].');
        });
      }

      res.status(201).json({
        ...newPayment,
        member_id: newPayment.memberId
      });
    } catch (error: any) {
      const rawKey = req.headers['x-idempotency-key'] || req.body?.idempotencyKey || req.body?.idempotency_key;
      const idempotencyKey = typeof rawKey === 'string' && rawKey.trim().length > 0 ? rawKey.trim() : null;

      if (idempotencyKey) {
        // A concurrent race may cause P2002 OR an optimistic lock conflict (count: 0)
        // OR a balance check failure because the winner deducted the dues first.
        // Poll briefly for the winning transaction to complete its commit:
        for (let attempt = 0; attempt < 5; attempt++) {
          const existingPayment = await prisma.payment.findUnique({
            where: { idempotencyKey }
          });

          if (existingPayment) {
            const targetMemberId = req.params.id || req.body.member_id || req.body.memberId;
            const { amount, mode, date, status, cycleId, cycle_id } = req.body;
            const specifiedCycleId = cycleId || cycle_id;
            const parsedAmount = Number(amount);

            const matchesGym = existingPayment.gymId === req.user.gymId;
            const matchesMember = existingPayment.memberId === targetMemberId;
            const matchesAmount = existingPayment.amount === parsedAmount;
            const matchesMode = existingPayment.mode === mode;
            const matchesDate = existingPayment.date === date;
            const matchesStatus = existingPayment.status === status;

            let matchesCycle = false;
            if (specifiedCycleId) {
              matchesCycle = existingPayment.cycleId === specifiedCycleId;
            } else {
              if (!existingPayment.cycleId) {
                matchesCycle = true;
              } else {
                const cycle = await prisma.membershipCycle.findFirst({
                  where: { id: existingPayment.cycleId, memberId: targetMemberId, gymId: req.user.gymId }
                });
                matchesCycle = !!cycle;
              }
            }

            if (matchesGym && matchesMember && matchesAmount && matchesMode && matchesDate && matchesStatus && matchesCycle) {
              if (existingPayment.status === 'Completed') {
                dispatchPaymentReceipt({ paymentId: existingPayment.id, gymId: req.user.gymId }).catch(() => {});
              }
              return res.status(200).json({
                ...existingPayment,
                member_id: existingPayment.memberId,
                idempotency_replayed: true
              });
            } else {
              return res.status(409).json({
                error: 'Conflict: Idempotency key already used for a different payment request.'
              });
            }
          }

          // If concurrent request is still committing, wait 30ms before retry
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      }

      if (error.statusCode) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('Record payment error:', error);
      res.status(400).json({ error: error.message || 'Failed to create payment' });
    }
  };

  app.post('/api/payments', authenticateToken, handleRecordPayment);
  app.post('/api/members/:id/payments', authenticateToken, handleRecordPayment);

  // ==========================================
  // PHASE A5.26B: ANALYTICS V1 BACKEND API
  // Fully locked data contract from A5.26Aâ€“A5.26B2
  // Read-only, gym-scoped, deterministic metrics
  // ==========================================
  app.get('/api/analytics', authenticateToken, async (req: any, res: any) => {
    try {
      if (!req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }
      const gymId = req.user.gymId;

      // Period resolution
      const rawPeriod = typeof req.query.period === 'string' ? req.query.period.trim() : '';
      const allowedPeriods = ['this-month', 'last-month', '3-months', '6-months', '1-year'];
      const periodKey = allowedPeriods.includes(rawPeriod) ? rawPeriod : 'this-month';

      const pad = (n: number) => String(n).padStart(2, '0');
      const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
      const toISODate = (d: any): string => {
        if (!d) return '';
        if (typeof d === 'string') return d.slice(0, 10);
        if (d instanceof Date) return fmt(d);
        return fmt(new Date(d));
      };
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

      const todayISO = calendarDateInZone(new Date(), BUSINESS_TIME_ZONE);
      const [year, monthNumber] = todayISO.split('-').map(Number);
      const month = monthNumber - 1; // 0-indexed business-calendar month
      const todayCalendar = new Date(Date.UTC(year, month, Number(todayISO.slice(8, 10))));

      let startDate: string;
      let endDate: string;
      let previousStartDate: string;
      let previousEndDate: string;
      let label: string;

      if (periodKey === 'last-month') {
        label = 'LAST MONTH';
        const start = new Date(Date.UTC(year, month - 1, 1));
        const end = new Date(Date.UTC(year, month, 0));
        const prevStart = new Date(Date.UTC(year, month - 2, 1));
        const prevEnd = new Date(Date.UTC(year, month - 1, 0));
        startDate = fmt(start);
        endDate = fmt(end);
        previousStartDate = fmt(prevStart);
        previousEndDate = fmt(prevEnd);
      } else if (periodKey === '3-months') {
        label = 'LAST 3 MONTHS';
        const start = new Date(Date.UTC(year, month - 2, 1));
        const end = new Date(Date.UTC(year, month + 1, 0));
        const prevStart = new Date(Date.UTC(year, month - 5, 1));
        const prevEnd = new Date(Date.UTC(year, month - 2, 0));
        startDate = fmt(start);
        endDate = fmt(end);
        previousStartDate = fmt(prevStart);
        previousEndDate = fmt(prevEnd);
      } else if (periodKey === '6-months') {
        label = 'LAST 6 MONTHS';
        const start = new Date(Date.UTC(year, month - 5, 1));
        const end = new Date(Date.UTC(year, month + 1, 0));
        const prevStart = new Date(Date.UTC(year, month - 11, 1));
        const prevEnd = new Date(Date.UTC(year, month - 5, 0));
        startDate = fmt(start);
        endDate = fmt(end);
        previousStartDate = fmt(prevStart);
        previousEndDate = fmt(prevEnd);
      } else if (periodKey === '1-year') {
        label = 'LAST 1 YEAR';
        const start = new Date(Date.UTC(year, month - 11, 1));
        const end = new Date(Date.UTC(year, month + 1, 0));
        const prevStart = new Date(Date.UTC(year, month - 23, 1));
        const prevEnd = new Date(Date.UTC(year, month - 11, 0));
        startDate = fmt(start);
        endDate = fmt(end);
        previousStartDate = fmt(prevStart);
        previousEndDate = fmt(prevEnd);
      } else {
        // Default: this-month
        label = 'THIS MONTH';
        const start = new Date(Date.UTC(year, month, 1));
        const end = new Date(Date.UTC(year, month + 1, 0));
        const prevStart = new Date(Date.UTC(year, month - 1, 1));
        const prevEnd = new Date(Date.UTC(year, month, 0));
        startDate = fmt(start);
        endDate = fmt(end);
        previousStartDate = fmt(prevStart);
        previousEndDate = fmt(prevEnd);
      }

      // Comparison helper
      const calcChange = (current: number, previous: number) => {
        if (previous === 0) {
          if (current === 0) {
            return { diff: 0, percentage: 0, direction: 'neutral' as const };
          }
          return { diff: current, percentage: 100, direction: 'up' as const };
        }
        const diff = current - previous;
        const percentage = Number(((diff / previous) * 100).toFixed(1));
        let direction: 'up' | 'down' | 'neutral' = 'neutral';
        if (diff > 0) direction = 'up';
        else if (diff < 0) direction = 'down';
        return { diff, percentage, direction };
      };

      // 1. Fetch gym-scoped datasets
      const [payments, cycles, renewalRequests, members] = await Promise.all([
        prisma.payment.findMany({
          where: { gymId, status: 'Completed' },
          include: {
            member: {
              select: { id: true, name: true, phone: true }
            },
            cycle: {
              include: {
                payments: {
                  where: { status: 'Completed' },
                  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
                }
              }
            }
          }
        }),
        prisma.membershipCycle.findMany({
          where: { gymId },
          orderBy: [{ memberId: 'asc' }, { cycleNumber: 'asc' }]
        }),
        prisma.renewalRequest.findMany({
          where: { gymId, responseStatus: 200 }
        }),
        prisma.member.findMany({
          where: { gymId }
        })
      ]);

      // ----------------------------------------------------
      // REVENUE (Locked A5.26A Contract: Sum of Completed Payment.amount on Payment.date)
      // ----------------------------------------------------
      const currentRevenue = payments
        .filter((p) => {
          const pDate = toISODate(p.date);
          return pDate >= startDate && pDate <= endDate;
        })
        .reduce((sum, p) => sum + p.amount, 0);

      const previousRevenue = payments
        .filter((p) => {
          const pDate = toISODate(p.date);
          return pDate >= previousStartDate && pDate <= previousEndDate;
        })
        .reduce((sum, p) => sum + p.amount, 0);

      const revenueChange = calcChange(currentRevenue, previousRevenue);

      // ----------------------------------------------------
      // NEW MEMBERS (Locked A5.26A2 Contract: cycleNumber=1 startDate or legacy start_date)
      // ----------------------------------------------------
      const membersWithCycle = new Set(cycles.map((c) => c.memberId));
      const newMemberDates: string[] = [];

      for (const c of cycles) {
        if (c.cycleNumber === 1 && c.startDate) {
          newMemberDates.push(toISODate(c.startDate));
        }
      }
      for (const m of members) {
        if (!membersWithCycle.has(m.id) && m.start_date) {
          newMemberDates.push(toISODate(m.start_date));
        }
      }

      const currentNewMembers = newMemberDates.filter((d) => d >= startDate && d <= endDate).length;
      const previousNewMembers = newMemberDates.filter((d) => d >= previousStartDate && d <= previousEndDate).length;
      const newMembersChange = calcChange(currentNewMembers, previousNewMembers);

      // ----------------------------------------------------
      // RENEWALS (Locked A5.26A3 Contract: RenewalRequest.createdAt or MembershipCycle.createdAt)
      // ----------------------------------------------------
      const renewalReqByCycleId = new Map<string, any>();
      for (const rr of renewalRequests) {
        if (rr.cycleId && !renewalReqByCycleId.has(rr.cycleId)) {
          renewalReqByCycleId.set(rr.cycleId, rr);
        }
      }

      const renewalDates: string[] = [];
      for (const c of cycles) {
        if (c.cycleNumber > 1) {
          const rr = renewalReqByCycleId.get(c.id);
          const evDate = rr ? toISODate(rr.createdAt) : toISODate(c.createdAt);
          if (evDate) {
            renewalDates.push(evDate);
          }
        }
      }

      const currentRenewals = renewalDates.filter((d) => d >= startDate && d <= endDate).length;
      const previousRenewals = renewalDates.filter((d) => d >= previousStartDate && d <= previousEndDate).length;
      const renewalsChange = calcChange(currentRenewals, previousRenewals);

      // ----------------------------------------------------
      // EXPIRED WITHOUT RENEWAL (Latest cycle expired inside period without subsequent cycle)
      // ----------------------------------------------------
      const maxCycleByMember = new Map<string, any>();
      for (const c of cycles) {
        const existing = maxCycleByMember.get(c.memberId);
        if (!existing || c.cycleNumber > existing.cycleNumber) {
          maxCycleByMember.set(c.memberId, c);
        }
      }

      const expiredDates: string[] = [];
      for (const c of cycles) {
        const maxC = maxCycleByMember.get(c.memberId);
        if (maxC && maxC.id === c.id && c.expiryDate) {
          expiredDates.push(toISODate(c.expiryDate));
        }
      }
      for (const m of members) {
        if (!membersWithCycle.has(m.id) && m.expiry_date && m.status !== 'Active') {
          expiredDates.push(toISODate(m.expiry_date));
        }
      }

      const currentExpired = expiredDates.filter((d) => d >= startDate && d <= endDate).length;
      const previousExpired = expiredDates.filter((d) => d >= previousStartDate && d <= previousEndDate).length;
      const expiredChange = calcChange(currentExpired, previousExpired);

      // ----------------------------------------------------
      // DUES COLLECTED (Locked A5.26A4 Contract: Subsequent completed payments against cycle)
      // ----------------------------------------------------
      const periodCompletedPayments = payments.filter((p) => {
        const pDate = toISODate(p.date);
        return pDate >= startDate && pDate <= endDate;
      });
      const prevPeriodCompletedPayments = payments.filter((p) => {
        const pDate = toISODate(p.date);
        return pDate >= previousStartDate && pDate <= previousEndDate;
      });

      const duesSettlementPayments: Array<{
        id: string;
        amount: number;
        date: string;
        mode: string;
        memberName: string;
        planName: string;
      }> = [];

      let currentDuesCollected = 0;
      for (const p of periodCompletedPayments) {
        if (p.cycle && p.cycle.payments) {
          const paymentIndex = p.cycle.payments.findIndex((cp) => cp.id === p.id);
          if (paymentIndex > 0) {
            currentDuesCollected += p.amount;
            duesSettlementPayments.push({
              id: p.id,
              amount: p.amount,
              date: toISODate(p.date),
              mode: p.mode || 'Other',
              memberName: p.member?.name || 'Member',
              planName: p.cycle?.planName || 'Membership'
            });
          }
        }
      }

      let previousDuesCollected = 0;
      for (const p of prevPeriodCompletedPayments) {
        if (p.cycle && p.cycle.payments) {
          const paymentIndex = p.cycle.payments.findIndex((cp) => cp.id === p.id);
          if (paymentIndex > 0) {
            previousDuesCollected += p.amount;
          }
        }
      }
      const duesCollectedChange = calcChange(currentDuesCollected, previousDuesCollected);

      // Sort recent settlements descending by date then id
      duesSettlementPayments.sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.id.localeCompare(a.id);
      });
      const recentSettlements = duesSettlementPayments.slice(0, 5);

      // ----------------------------------------------------
      // POINT-IN-TIME PENDING DUES (Current state with Overdue vs Upcoming split)
      // ----------------------------------------------------
      let totalPendingDues = 0;
      let overduePendingDues = 0;
      let upcomingPendingDues = 0;

      for (const m of members) {
        const dues = m.pending_dues || 0;
        if (dues > 0) {
          totalPendingDues += dues;
          if (m.due_date && toISODate(m.due_date) < todayISO) {
            overduePendingDues += dues;
          } else {
            upcomingPendingDues += dues;
          }
        }
      }

      // ----------------------------------------------------
      // ACTIVE MEMBERS HELPER (Accurate point-in-time calculation)
      // ----------------------------------------------------
      const cyclesByMember = new Map<string, any[]>();
      for (const c of cycles) {
        if (!cyclesByMember.has(c.memberId)) {
          cyclesByMember.set(c.memberId, []);
        }
        cyclesByMember.get(c.memberId)!.push(c);
      }

      const getActiveCountOnDate = (pointDate: string): number => {
        let count = 0;
        for (const m of members) {
          const memCycles = cyclesByMember.get(m.id);
          if (memCycles && memCycles.length > 0) {
            const hasSpanningCycle = memCycles.some(
              (c) => c.startDate && c.expiryDate && toISODate(c.startDate) <= pointDate && toISODate(c.expiryDate) >= pointDate
            );
            if (hasSpanningCycle) {
              count++;
            }
          } else {
            if (m.start_date && toISODate(m.start_date) <= pointDate) {
              if (!m.expiry_date || toISODate(m.expiry_date) >= pointDate) {
                count++;
              }
            }
          }
        }
        return count;
      };

      const totalActiveToday = getActiveCountOnDate(todayISO);

      // ----------------------------------------------------
      // BUCKET GENERATION: REVENUE TREND, NEW VS RENEWALS, MEMBER GROWTH
      // ----------------------------------------------------
      const paymentAmountByDate = new Map<string, number>();
      for (const p of payments) {
        const d = toISODate(p.date);
        paymentAmountByDate.set(d, (paymentAmountByDate.get(d) || 0) + p.amount);
      }

      const isMultiMonth = ['3-months', '6-months', '1-year'].includes(periodKey);

      let revenueTrend: any[] = [];
      let newVsRenewals: any[] = [];
      let memberGrowth: any[] = [];

      if (!isMultiMonth) {
        // Daily buckets for this-month / last-month
        let curStart: Date;
        let curEnd: Date;
        let prevStart: Date;
        let prevEnd: Date;

        if (periodKey === 'last-month') {
          curStart = new Date(Date.UTC(year, month - 1, 1));
          curEnd = new Date(Date.UTC(year, month, 0));
          prevStart = new Date(Date.UTC(year, month - 2, 1));
          prevEnd = new Date(Date.UTC(year, month - 1, 0));
        } else {
          curStart = new Date(Date.UTC(year, month, 1));
          curEnd = new Date(Date.UTC(year, month + 1, 0));
          prevStart = new Date(Date.UTC(year, month - 1, 1));
          prevEnd = new Date(Date.UTC(year, month, 0));
        }

        const daysInCur = curEnd.getUTCDate();
        const daysInPrev = prevEnd.getUTCDate();

        for (let d = 1; d <= daysInCur; d++) {
          const dStr = pad(d);
          const curDateStr = `${curStart.getUTCFullYear()}-${pad(curStart.getUTCMonth() + 1)}-${dStr}`;
          const label = `${dStr} ${monthNames[curStart.getUTCMonth()]}`;
          const prevDateStr = d <= daysInPrev ? `${prevStart.getUTCFullYear()}-${pad(prevStart.getUTCMonth() + 1)}-${dStr}` : null;

          const curRev = paymentAmountByDate.get(curDateStr) || 0;
          const prevRev = prevDateStr ? (paymentAmountByDate.get(prevDateStr) || 0) : 0;
          revenueTrend.push({
            date: curDateStr,
            label,
            current: curRev,
            previous: prevRev
          });

          const curNew = newMemberDates.filter((x) => x === curDateStr).length;
          const curRen = renewalDates.filter((x) => x === curDateStr).length;
          newVsRenewals.push({
            date: curDateStr,
            label,
            newMembers: curNew,
            renewals: curRen
          });

          const curExp = expiredDates.filter((x) => x === curDateStr).length;
          const curActive = getActiveCountOnDate(curDateStr);
          memberGrowth.push({
            date: curDateStr,
            label,
            totalActive: curActive,
            newJoined: curNew,
            expired: curExp
          });
        }
      } else {
        // Monthly buckets for 3-months / 6-months / 1-year
        const mCount = periodKey === '3-months' ? 3 : periodKey === '6-months' ? 6 : 12;
        const startMonthOffset = mCount - 1;

        const getMonthsList = (sYear: number, sMonth: number, count: number) => {
          const list: Array<{ key: string; label: string; lastDate: string }> = [];
          for (let i = 0; i < count; i++) {
            const d = new Date(Date.UTC(sYear, sMonth + i, 1));
            const y = d.getUTCFullYear();
            const m = d.getUTCMonth();
            const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
            list.push({
              key: `${y}-${pad(m + 1)}`,
              label: `${monthNames[m]} ${y}`,
              lastDate: `${y}-${pad(m + 1)}-${pad(lastDay)}`
            });
          }
          return list;
        };

        const curMonths = getMonthsList(year, month - startMonthOffset, mCount);
        const prevMonths = getMonthsList(year, month - (startMonthOffset + mCount), mCount);

        for (let i = 0; i < mCount; i++) {
          const curM = curMonths[i];
          const prevM = prevMonths[i];

          let curRev = 0;
          for (const [d, amt] of paymentAmountByDate.entries()) {
            if (d.startsWith(curM.key)) curRev += amt;
          }
          let prevRev = 0;
          for (const [d, amt] of paymentAmountByDate.entries()) {
            if (d.startsWith(prevM.key)) prevRev += amt;
          }
          revenueTrend.push({
            month: curM.key,
            label: curM.label,
            current: curRev,
            previous: prevRev
          });

          const curNew = newMemberDates.filter((x) => x.startsWith(curM.key)).length;
          const curRen = renewalDates.filter((x) => x.startsWith(curM.key)).length;
          newVsRenewals.push({
            month: curM.key,
            label: curM.label,
            newMembers: curNew,
            renewals: curRen
          });

          const curExp = expiredDates.filter((x) => x.startsWith(curM.key)).length;
          const curActive = getActiveCountOnDate(curM.lastDate);
          memberGrowth.push({
            month: curM.key,
            label: curM.label,
            totalActive: curActive,
            newJoined: curNew,
            expired: curExp
          });
        }
      }

      // ----------------------------------------------------
      // PLAN PERFORMANCE (Sorted by revenue descending)
      // ----------------------------------------------------
      const planRevenueMap = new Map<string, number>();
      for (const p of periodCompletedPayments) {
        const planName = p.cycle?.planName || 'Legacy / Unattributed';
        planRevenueMap.set(planName, (planRevenueMap.get(planName) || 0) + p.amount);
      }

      const planActiveCountMap = new Map<string, number>();
      for (const m of members) {
        const memCycles = cyclesByMember.get(m.id);
        let activePlan: string | null = null;
        if (memCycles && memCycles.length > 0) {
          const activeCycle = memCycles.find(
            (c) => c.startDate && c.expiryDate && toISODate(c.startDate) <= todayISO && toISODate(c.expiryDate) >= todayISO
          );
          if (activeCycle) {
            activePlan = activeCycle.planName || 'Legacy / Unattributed';
          }
        } else {
          if (m.start_date && toISODate(m.start_date) <= todayISO && (!m.expiry_date || toISODate(m.expiry_date) >= todayISO)) {
            activePlan = m.plan || 'Legacy / Unattributed';
          }
        }
        if (activePlan) {
          planActiveCountMap.set(activePlan, (planActiveCountMap.get(activePlan) || 0) + 1);
        }
      }

      const allPlanNames = new Set([...planRevenueMap.keys(), ...planActiveCountMap.keys()]);
      const planPerformance = Array.from(allPlanNames)
        .map((planName) => {
          const periodRevenue = planRevenueMap.get(planName) || 0;
          const activeMembers = planActiveCountMap.get(planName) || 0;
          const sharePercentage = currentRevenue > 0 ? Number(((periodRevenue / currentRevenue) * 100).toFixed(1)) : 0;
          return {
            planName,
            activeMembers,
            periodRevenue,
            sharePercentage
          };
        })
        .sort((a, b) => b.periodRevenue - a.periodRevenue || b.activeMembers - a.activeMembers);

      // ----------------------------------------------------
      // DUES SUMMARY
      // ----------------------------------------------------
      const duesEfficiencyDenom = currentDuesCollected + totalPendingDues;
      const collectionEfficiency =
        duesEfficiencyDenom > 0
          ? Number(((currentDuesCollected / duesEfficiencyDenom) * 100).toFixed(1))
          : (totalPendingDues === 0 && currentDuesCollected > 0 ? 100 : 0);

      const duesSummary = {
        collectedInPeriod: currentDuesCollected,
        totalPending: totalPendingDues,
        overdue: overduePendingDues,
        upcoming: upcomingPendingDues,
        settlementCount: duesSettlementPayments.length,
        collectionEfficiency
      };

      // ----------------------------------------------------
      // HEALTH INSIGHTS
      // ----------------------------------------------------
      const renewalDenom = currentRenewals + currentExpired;
      const renewalRate = renewalDenom > 0 ? Number(((currentRenewals / renewalDenom) * 100).toFixed(1)) : 100;
      const churnRate = totalActiveToday > 0 ? Number(((currentExpired / totalActiveToday) * 100).toFixed(1)) : 0;
      const avgRevenuePerMember = totalActiveToday > 0 ? Math.round(currentRevenue / totalActiveToday) : 0;

      // Top Collection Mode
      const modeAmountMap = new Map<string, number>();
      for (const p of periodCompletedPayments) {
        const mode = p.mode || 'Other';
        modeAmountMap.set(mode, (modeAmountMap.get(mode) || 0) + p.amount);
      }
      let topCollectionMode = 'None';
      let maxModeAmt = -1;
      for (const [mode, amt] of modeAmountMap.entries()) {
        if (amt > maxModeAmt) {
          maxModeAmt = amt;
          topCollectionMode = mode;
        }
      }

      const healthInsights = {
        renewalRate,
        churnRate,
        avgRevenuePerMember,
        topCollectionMode,
        activeMembersCount: totalActiveToday
      };

      // ----------------------------------------------------
      // RECOMMENDED ACTIONS (Data-driven actionable operational tasks)
      // ----------------------------------------------------
      const recommendedActions: string[] = [];

      // 1. Overdue pending dues
      const overdueMembers = members.filter((m) => (m.pending_dues || 0) > 0 && m.due_date && toISODate(m.due_date) < todayISO);
      if (overduePendingDues > 0 && overdueMembers.length > 0) {
        recommendedActions.push(
          `Collect â‚¹${overduePendingDues.toLocaleString('en-IN')} overdue from ${overdueMembers.length} ${overdueMembers.length === 1 ? 'member' : 'members'}`
        );
      }

      // 2. Upcoming renewals in the next 7 days
      const next7DaysDate = new Date(Date.UTC(year, month, todayCalendar.getUTCDate() + 7));
      const next7DaysISO = fmt(next7DaysDate);
      const expiringSoonMembers = members.filter((m) => {
        if (!m.expiry_date) return false;
        const exp = toISODate(m.expiry_date);
        return exp >= todayISO && exp <= next7DaysISO;
      });
      if (expiringSoonMembers.length > 0) {
        recommendedActions.push(
          `${expiringSoonMembers.length} ${expiringSoonMembers.length === 1 ? 'membership' : 'memberships'} expiring within the next 7 days`
        );
      }

      // 3. Expired without renewal
      if (currentExpired > 0) {
        recommendedActions.push(
          `${currentExpired} ${currentExpired === 1 ? 'member' : 'members'} lapsed in ${label.toLowerCase()} without renewing`
        );
      }

      // 4. Period comparison alerts
      if (revenueChange.direction === 'down') {
        recommendedActions.push(
          `Revenue is down ${Math.abs(revenueChange.percentage)}% (â‚¹${Math.abs(revenueChange.diff).toLocaleString('en-IN')}) compared to previous period`
        );
      } else if (revenueChange.direction === 'up' && revenueChange.percentage > 0) {
        recommendedActions.push(
          `Revenue grew by ${revenueChange.percentage}% (+â‚¹${revenueChange.diff.toLocaleString('en-IN')}) vs previous period`
        );
      }

      // 5. Renewal rate alert
      if (renewalRate < 60 && currentExpired > 0) {
        recommendedActions.push(
          `Renewal rate is ${renewalRate}% â€” follow up with recently expired members`
        );
      }

      // 6. New members joined
      if (currentNewMembers > 0) {
        recommendedActions.push(
          `${currentNewMembers} new ${currentNewMembers === 1 ? 'member' : 'members'} joined in ${label.toLowerCase()}`
        );
      }

      // ----------------------------------------------------
      // REVENUE BREAKDOWNS (By Payment Mode & By Plan)
      // ----------------------------------------------------
      const byPaymentMode = Array.from(modeAmountMap.entries()).map(([mode, amount]) => ({
        mode,
        amount,
        percentage: currentRevenue > 0 ? Number(((amount / currentRevenue) * 100).toFixed(1)) : 0
      }));

      const byPlan = Array.from(planRevenueMap.entries()).map(([planName, amount]) => ({
        planName,
        amount,
        percentage: currentRevenue > 0 ? Number(((amount / currentRevenue) * 100).toFixed(1)) : 0
      }));

      // Final structured response
      res.json({
        period: {
          key: periodKey,
          label,
          startDate,
          endDate,
          previousStartDate,
          previousEndDate
        },
        kpis: {
          revenue: {
            current: currentRevenue,
            previous: previousRevenue,
            diff: revenueChange.diff,
            percentage: revenueChange.percentage,
            direction: revenueChange.direction
          },
          newMembers: {
            current: currentNewMembers,
            previous: previousNewMembers,
            diff: newMembersChange.diff,
            percentage: newMembersChange.percentage,
            direction: newMembersChange.direction
          },
          renewals: {
            current: currentRenewals,
            previous: previousRenewals,
            diff: renewalsChange.diff,
            percentage: renewalsChange.percentage,
            direction: renewalsChange.direction
          },
          expiredWithoutRenewal: {
            current: currentExpired,
            previous: previousExpired,
            diff: expiredChange.diff,
            percentage: expiredChange.percentage,
            direction: expiredChange.direction
          },
          duesCollected: {
            current: currentDuesCollected,
            previous: previousDuesCollected,
            diff: duesCollectedChange.diff,
            percentage: duesCollectedChange.percentage,
            direction: duesCollectedChange.direction
          },
          pendingDues: {
            total: totalPendingDues,
            overdue: overduePendingDues,
            upcoming: upcomingPendingDues
          }
        },
        revenueTrend,
        newVsRenewals,
        memberGrowth,
        planPerformance,
        duesSummary,
        healthInsights,
        recommendedActions,
        breakdowns: {
          byPaymentMode,
          byPlan
        },
        recentSettlements
      });
    } catch (error: any) {
      console.error('Analytics error:', error);
      res.status(500).json({ error: 'Failed to compute analytics' });
    }
  });

  app.get('/api/messages', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      
      const messages = await prisma.message.findMany({
        where: { gymId: req.user.gymId },
        orderBy: { sent_at: 'desc' },
        include: {
          member: {
            select: {
              id: true,
              name: true,
              phone: true,
              photo_url: true
            }
          }
        }
      });
      
      const formatted = messages.map(m => {
        // Genuine Meta delivery webhook verified DELIVERED:
        // Must be provider 'meta', have providerMessageId, have deliveredAt timestamp, and status DELIVERED
        const { isWebhookVerifiedDelivered, isWebhookVerifiedFailed } =
          classifyMetaDeliveryEvidence({
            provider: m.provider,
            providerMessageId: m.providerMessageId,
            status: m.status,
            providerStatus: m.providerStatus,
            deliveredAt: m.deliveredAt,
          });

        let truthfulStatus = m.status;
        if (!isWebhookVerifiedDelivered && (m.status === 'Delivered' || m.status === 'Recorded' || m.status === 'Recorded / Not Sent')) {
          truthfulStatus = 'Recorded / Not Sent';
        }

        return {
          ...m,
          member: m.member ? { ...m.member, name: m.member.name?.trim() || 'Unknown member' } : null,
          status: truthfulStatus,
          isWebhookVerifiedDelivered,
          isWebhookVerifiedFailed,
          member_id: m.memberId
        };
      });
      
      res.json(formatted);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Failed to fetch messages' });
    }
  });

  app.post('/api/messages', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      
      const { member_id, memberId, type, sent_at } = req.body;
      const targetMemberId = member_id || memberId;
      
      if (!targetMemberId || !type) {
        return res.status(400).json({ error: 'Missing required fields' });
      }

      // Requirement 5: Disable misleading simulated broadcasts
      if (type === 'Broadcast') {
        return res.status(400).json({ 
          error: 'Simulated broadcasts are disabled. Bulk messaging requires Meta template approval and authorized recipients.' 
        });
      }
      
      const member = await prisma.member.findUnique({
        where: { id: targetMemberId }
      });
      
      if (!member || member.gymId !== req.user.gymId) {
        return res.status(404).json({ error: 'Member not found in your gym' });
      }

      // Phase A5.9: Server-side reminder classification based on verified member state
      let classifiedType: string;

      if (member.status === 'Expired') {
        // RULE B: Expired member follow-up (regardless of whether they also have dues)
        classifiedType = 'Membership Expired';
      } else if (member.pending_dues > 0) {
        // RULE A: Active member with verified pending dues > 0
        classifiedType = 'Pending Dues';
      } else if (member.status === 'Expiring Soon') {
        // RULE C: Upcoming expiry reminder
        classifiedType = 'Expiry Reminder';
      } else if (member.expiry_date) {
        const today = getBusinessTodayString();
        const exp = member.expiry_date.slice(0, 10);
        const diffMs = new Date(exp).getTime() - new Date(today).getTime();
        const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
        if (diffDays >= 0 && diffDays <= 7) {
          classifiedType = 'Expiry Reminder';
        } else {
          return res.status(400).json({ 
            error: 'Member is active with no pending dues or upcoming expiry requiring a reminder.' 
          });
        }
      } else {
        return res.status(400).json({ 
          error: 'Member is active with no pending dues or upcoming expiry requiring a reminder.' 
        });
      }

      // Phase A5.10: 24-Hour Cooldown Protection per reminder type
      // Maximum ONE manual reminder record per 24 hours for the same gym, member, and reminder type.
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recentDuplicate = await prisma.message.findFirst({
        where: {
          gymId: req.user.gymId,
          memberId: targetMemberId,
          type: classifiedType,
          OR: [
            { createdAt: { gte: twentyFourHoursAgo } },
            { sent_at: { gte: twentyFourHoursAgo.toISOString() } }
          ]
        },
        orderBy: { createdAt: 'desc' }
      });

      if (recentDuplicate) {
        return res.status(200).json({
          ...recentDuplicate,
          member_id: recentDuplicate.memberId,
          duplicatePrevented: true,
          message: 'Reminder already recorded for this member within the last 24 hours.'
        });
      }

      // Requirement 1 & 6: Enforce truthful status on backend.
      // Internal-only message creations do NOT go through Meta Cloud API dispatch.
      // Therefore, they can NEVER be marked 'Delivered' or 'Sent'.
      const truthfulStatus = 'Recorded / Not Sent';
      
      const newMessage = await prisma.message.create({
        data: {
          type: classifiedType,
          status: truthfulStatus,
          sent_at: (typeof sent_at === 'string' && sent_at.trim()) ? sent_at.trim() : new Date().toISOString(),
          memberId: targetMemberId,
          gymId: req.user.gymId
        }
      });
      
      res.status(201).json({
        ...newMessage,
        member_id: newMessage.memberId
      });
    } catch (error) {
      console.error(error);
      res.status(400).json({ error: 'Failed to create message' });
    }
  });

  // Controlled single-member WhatsApp test send status check (Phase AS3 / Demo UI)
  app.get('/api/messages/test-whatsapp', authenticateToken, (req, res) => {
    res.json({
      enabled: isWhatsAppLiveSendEnabled()
    });
  });

  // Controlled single-member WhatsApp test send (Phase AS3)
  app.post('/api/messages/test-whatsapp', authenticateToken, async (req, res) => {
    try {
      return await createManualWhatsAppTestHandler(prisma)(req, res);
    } catch (error) {
      console.error('Error in test-whatsapp endpoint:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });


  app.get('/api/reminder-configs', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      const gymId = req.user.gymId;

      // Phase A4.4C: Ensure the 4 required types exist for this gym:
      // 1. 7-day: gym_expiry_7_day_reminder (default is_active: true)
      // 2. 3-day: gym_expiry_3_day_reminder (default is_active: true)
      // 3. expired: gym_membership_expired_reminder (default is_active: false)
      // 4. pending-dues: gym_pending_dues_reminder (default is_active: false)
      // Existing type 'overdue' is preserved as legacy.
      const existingConfigs = await prisma.reminderConfig.findMany({
        where: { gymId }
      });

      const existingTypes = new Set(existingConfigs.map(c => c.type));
      
      const defaultConfigs: { type: string; is_active: boolean; template_text: string }[] = [
        { type: '7-day', is_active: true, template_text: 'Hi {{name}}, your gym membership expires in 7 days on {{date}}.' },
        { type: '3-day', is_active: true, template_text: 'Hi {{name}}, friendly reminder that your gym membership expires in 3 days!' },
        { type: 'expired', is_active: false, template_text: 'Hi {{name}}, your gym membership expired on {{date}}. Please renew to continue.' },
        { type: 'pending-dues', is_active: false, template_text: 'Hi {{name}}, you have pending dues of {{amount}}. Please pay to continue access.' },
        { type: 'payment-receipt', is_active: false, template_text: 'Hi {{name}}, payment of {{amount}} received for {{gym}}.' },
        { type: 'reactivation', is_active: false, template_text: 'gym_member_reactivation' },
      ];

      for (const def of defaultConfigs) {
        if (!existingTypes.has(def.type)) {
          await prisma.reminderConfig.create({
            data: {
              gymId,
              type: def.type,
              is_active: def.is_active,
              template_text: def.template_text
            }
          });
        }
      }
      
      const configs = await prisma.reminderConfig.findMany({
        where: { gymId }
      });
      
      res.json(configs);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Failed to fetch reminder configs' });
    }
  });

  app.put('/api/reminder-configs/:type', authenticateToken, async (req, res) => {
    try {
      if (!req.user.gymId) return res.status(403).json({ error: 'Not associated with a gym' });
      
      // Phase A4.4C: Allow only authorized gym administrators or owners to change settings
      const allowedRoles = ['admin', 'owner', 'super_admin'];
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Forbidden. Gym administration or ownership required to update reminder settings.' });
      }

      const type = req.params.type;
      // 4 required types + legacy overdue + payment-receipt + reactivation
      const allowedTypes = ['7-day', '3-day', 'expired', 'pending-dues', 'overdue', 'payment-receipt', 'reactivation'];
      
      if (!allowedTypes.includes(type)) {
        return res.status(400).json({ error: 'Invalid config type' });
      }
      
      const { is_active, template_text } = req.body;
      if (typeof is_active !== 'boolean' && typeof template_text !== 'string') {
        return res.status(400).json({ error: 'No valid fields provided to update' });
      }
      
      const updateData: { is_active?: boolean; template_text?: string } = {};
      if (typeof is_active === 'boolean') updateData.is_active = is_active;
      if (typeof template_text === 'string' && template_text.trim() !== '') {
        updateData.template_text = template_text;
      }
      
      const defaultTemplates: Record<string, string> = {
        '7-day': 'Hi {{name}}, your gym membership expires in 7 days on {{date}}.',
        '3-day': 'Hi {{name}}, friendly reminder that your gym membership expires in 3 days!',
        'expired': 'Hi {{name}}, your gym membership expired on {{date}}. Please renew to continue.',
        'pending-dues': 'Hi {{name}}, you have pending dues of {{amount}}. Please pay to continue access.',
        'overdue': 'Hi {{name}}, your payment of {{amount}} is overdue. Please pay to continue access.',
        'payment-receipt': 'Hi {{name}}, payment of {{amount}} received for {{gym}}.',
        'reactivation': 'gym_member_reactivation'
      };

      // Upsert using composite unique key to guarantee tenant isolation
      const updatedConfig = await prisma.reminderConfig.upsert({
        where: {
          gymId_type: {
            gymId: req.user.gymId,
            type: type
          }
        },
        create: {
          gymId: req.user.gymId,
          type: type,
          is_active: typeof is_active === 'boolean' ? is_active : (type === '7-day' || type === '3-day'),
          template_text: typeof template_text === 'string' && template_text.trim() !== '' ? template_text : defaultTemplates[type]
        },
        update: updateData
      });

      // Record AuditLog for tenant configuration change
      await prisma.auditLog.create({
        data: {
          actorUserId: req.user.id,
          actorRole: req.user.role,
          action: 'REMINDER_CONFIG_UPDATED',
          targetType: 'ReminderConfig',
          targetId: updatedConfig.id,
          gymId: req.user.gymId,
          metadata: {
            type,
            is_active: updatedConfig.is_active
          }
        }
      });
      
      res.json(updatedConfig);
    } catch (error: any) {
      console.error(error);
      if (error.code === 'P2025') {
        return res.status(404).json({ error: 'Reminder config not found' });
      }
      res.status(500).json({ error: 'Failed to update reminder config' });
    }
  });

  // Phase A4.6C-2B: Accurate Financial Calculation Helper for Pending Dues Previews
  interface PendingDuesFinancials {
    isReconciled: boolean;
    totalFee: number | null;
    amountPaid: number | null;
    pendingDues: number;
    totalFeeStr: string;
    amountPaidStr: string;
    pendingDuesStr: string;
    reconciliationStatus: 'VERIFIED' | 'MANUAL_REVIEW';
    missingData: string[];
  }

  function calculatePendingDuesFinancials(
    member: {
      id: string;
      pending_dues: number;
      plan?: string | null;
      due_date?: string | null;
    },
    cycles: Array<{
      id: string;
      memberId: string;
      cycleNumber: number;
      planPrice: number;
      amountPaid: number;
      balanceDue: number;
      reconciliationStatus: string;
    }>,
    completedPayments: Array<{
      id: string;
      memberId: string;
      amount: number;
      cycleId?: string | null;
    }>
  ): PendingDuesFinancials {
    const pendingDues = member.pending_dues;
    const memberCycles = cycles.filter(c => c.memberId === member.id);

    // STEP 1: For members with no MembershipCycle (Legacy Member):
    // - Do not aggregate historical payments to estimate current cycle fee
    // - Do not invent amountPaid or planPrice
    // - Display known member.pending_dues separately from unverified amounts
    // - Mark incomplete financial information as MANUAL_REVIEW / DATA_MISSING
    if (memberCycles.length === 0) {
      const missingData = ['Legacy member without verified cycle records (MANUAL_REVIEW)'];
      if (!member.due_date) {
        missingData.push('Due date not recorded');
      }
      return {
        isReconciled: false,
        totalFee: null,
        amountPaid: null,
        pendingDues,
        totalFeeStr: 'Data missing / Needs review',
        amountPaidStr: 'Data missing / Needs review',
        pendingDuesStr: String(pendingDues),
        reconciliationStatus: 'MANUAL_REVIEW',
        missingData
      };
    }

    // STEP 2: For cycle-aware members:
    // Use MembershipCycle financial figures only when the relevant cycle is identified and reconciliationStatus is VERIFIED
    const unpaidCycles = memberCycles.filter(c => c.balanceDue > 0);

    if (unpaidCycles.length === 0) {
      return {
        isReconciled: false,
        totalFee: null,
        amountPaid: null,
        pendingDues,
        totalFeeStr: 'Data missing / Needs review',
        amountPaidStr: 'Data missing / Needs review',
        pendingDuesStr: String(pendingDues),
        reconciliationStatus: 'MANUAL_REVIEW',
        missingData: ['Member dues do not reconcile with cycle balances (MANUAL_REVIEW)']
      };
    }

    if (unpaidCycles.length > 1) {
      return {
        isReconciled: false,
        totalFee: null,
        amountPaid: null,
        pendingDues,
        totalFeeStr: 'Data missing / Needs review',
        amountPaidStr: 'Data missing / Needs review',
        pendingDuesStr: String(pendingDues),
        reconciliationStatus: 'MANUAL_REVIEW',
        missingData: ['Multiple outstanding cycles with unpaid dues (MANUAL_REVIEW)']
      };
    }

    const targetCycle = unpaidCycles[0];

    if (targetCycle.reconciliationStatus !== 'VERIFIED') {
      return {
        isReconciled: false,
        totalFee: null,
        amountPaid: null,
        pendingDues,
        totalFeeStr: 'Data missing / Needs review',
        amountPaidStr: 'Data missing / Needs review',
        pendingDuesStr: String(pendingDues),
        reconciliationStatus: 'MANUAL_REVIEW',
        missingData: ['Target membership cycle has unverified financial records (MANUAL_REVIEW)']
      };
    }

    // Filter completed payments strictly linked to this cycle (do not combine payments from other cycles)
    const cyclePayments = completedPayments.filter(p => p.cycleId === targetCycle.id);
    const cyclePaidSum = cyclePayments.reduce((sum, p) => sum + p.amount, 0);

    // Cross-verify cycle arithmetic
    const cycleReconciled =
      targetCycle.balanceDue === pendingDues &&
      (targetCycle.amountPaid === cyclePaidSum || targetCycle.amountPaid + targetCycle.balanceDue === targetCycle.planPrice);

    if (!cycleReconciled) {
      return {
        isReconciled: false,
        totalFee: null,
        amountPaid: null,
        pendingDues,
        totalFeeStr: 'Data missing / Needs review',
        amountPaidStr: 'Data missing / Needs review',
        pendingDuesStr: String(pendingDues),
        reconciliationStatus: 'MANUAL_REVIEW',
        missingData: ['Cycle payments or balance mismatch member pending dues (MANUAL_REVIEW)']
      };
    }

    return {
      isReconciled: true,
      totalFee: targetCycle.planPrice,
      amountPaid: targetCycle.amountPaid,
      pendingDues,
      totalFeeStr: String(targetCycle.planPrice),
      amountPaidStr: String(targetCycle.amountPaid),
      pendingDuesStr: String(pendingDues),
      reconciliationStatus: 'VERIFIED',
      missingData: []
    };
  }

  // Read-Only Membership Reminder Preview (Phase A3.1)
  app.get('/api/reminders/expiry/preview', authenticateToken, async (req, res) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      const gymId = req.user.gymId;

      // 1. Fetch gym details for tenant isolation & branding
      const gym = await prisma.gym.findUnique({
        where: { id: gymId },
        select: { id: true, name: true, phone: true }
      });

      const gymName = gym?.name || 'Your Gym';
      const timezone = process.env.GYM_TIMEZONE || 'Asia/Kolkata';

      // 2. Calculate calendar dates in gym's applicable timezone
      const today = getGymTimezoneTodayString(timezone);
      const targetDate7Days = addCalendarDays(today, 7);
      const targetDate3Days = addCalendarDays(today, 3);
      const targetDateExpired = addCalendarDays(today, -1); // Exactly yesterday

      // 3. Fetch saved ReminderConfigs for 7-day, 3-day, expired, pending-dues, and legacy overdue
      const configs = await prisma.reminderConfig.findMany({
        where: {
          gymId,
          type: { in: ['7-day', '3-day', 'expired', 'pending-dues', 'overdue'] }
        }
      });

      const config7 = configs.find(c => c.type === '7-day');
      const config3 = configs.find(c => c.type === '3-day');
      const configExpired = configs.find(c => c.type === 'expired');
      const configPendingDues = configs.find(c => c.type === 'pending-dues');
      const configOverdue = configs.find(c => c.type === 'overdue');

      const is7DayActive = config7 ? config7.is_active : true;
      const is3DayActive = config3 ? config3.is_active : true;
      const isExpiredActive = configExpired ? configExpired.is_active : false;
      const isPendingDuesActive = configPendingDues ? configPendingDues.is_active : false;
      const isOverdueActive = configOverdue ? configOverdue.is_active : false;

      // 4. Fetch active membership plans for renewal fee mapping
      const membershipPlans = await prisma.membershipPlan.findMany({
        where: {
          gymId,
          isActive: true
        }
      });

      // 5. Fetch gym contact number from authenticated gym record (Requirement 8, 9, 10)
      // Strictly removed GYM_CONTACT_NUMBER / GYM_PHONE fallback values for tenant previews
      const rawGymPhone = gym?.phone?.trim();
      const gymContact = rawGymPhone ? rawGymPhone : 'Data missing';

      // 6. Fetch candidate members for this gym strictly (tenant-isolated)
      // Exclude inactive or cancelled members
      const candidateMembers = await prisma.member.findMany({
        where: {
          gymId,
          archivedAt: null,
          status: { notIn: ['Suspended', 'Cancelled', 'Inactive'] }
        },
        select: {
          id: true,
          name: true,
          phone: true,
          plan: true,
          status: true,
          start_date: true,
          expiry_date: true,
          pending_dues: true,
          due_date: true,
          whatsappConsentStatus: true,
          whatsappConsentAt: true,
          whatsappConsentSource: true,
          whatsappConsentWithdrawnAt: true,
          whatsappConsentPhone: true
        },
        orderBy: {
          expiry_date: 'asc'
        }
      });

      // Consent evaluation helper: verifies consentPhone strictly matches current normalized phone
      const evaluateMemberConsent = (member: typeof candidateMembers[0]) => {
        const normPhone = normalizeIndianMobile(member.phone);
        const rawStatus = member.whatsappConsentStatus || 'UNVERIFIED';

        let consentStatus: 'Consent Verified' | 'Consent Not Verified' | 'Opted Out' = 'Consent Not Verified';
        let consentAuthorized = false;

        if (rawStatus === 'CONSENTED') {
          // Requirement 18: Verify that consentPhone matches the member's current normalized phone
          if (normPhone && member.whatsappConsentPhone && member.whatsappConsentPhone === normPhone) {
            consentStatus = 'Consent Verified';
            consentAuthorized = true;
          } else {
            consentStatus = 'Consent Not Verified';
            consentAuthorized = false;
          }
        } else if (rawStatus === 'OPTED_OUT') {
          consentStatus = 'Opted Out';
          consentAuthorized = false;
        } else {
          consentStatus = 'Consent Not Verified';
          consentAuthorized = false;
        }

        return {
          rawStatus,
          consentStatus,
          consentAuthorized,
          consentPhone: member.whatsappConsentPhone || null,
          consentSource: member.whatsappConsentSource || null,
          consentAt: member.whatsappConsentAt ? member.whatsappConsentAt.toISOString() : null,
          consentWithdrawnAt: member.whatsappConsentWithdrawnAt ? member.whatsappConsentWithdrawnAt.toISOString() : null
        };
      };

      // 7. Verified 7-Day Template Builder (gym_expiry_7_day_reminder, language: en_IN)
      const build7DayMemberPreview = (member: typeof candidateMembers[0], targetDate: string) => {
        const formattedDate = formatDisplayDate(targetDate);
        const planName = member.plan || 'Standard';
        const parameters = [member.name, gymName, planName, formattedDate];
        const previewText = `Dear ${member.name},

Your membership at ${gymName} will expire on ${formattedDate}.

Membership Plan: ${planName}
Expiry Date: ${formattedDate}

Please renew your membership before the expiry date to continue your workouts without interruption.

Contact your gym or visit the reception to complete your renewal.

If you have already renewed, kindly disregard this reminder.

Thank you for being part of our gym!`;

        const consent = evaluateMemberConsent(member);
        const templateReadiness = 'READY';
        const missingData: string[] = [];
        // Requirement 19 & 20: Separate template-data readiness from consent authorization.
        // A member with complete template data but UNVERIFIED or OPTED_OUT consent must still be NOT ELIGIBLE FOR SENDING.
        const sendReadiness = consent.consentAuthorized ? 'READY' : 'NOT ELIGIBLE FOR SENDING';

        return {
          id: member.id,
          name: member.name,
          phone: member.phone,
          plan: member.plan,
          status: member.status,
          expiryDate: targetDate,
          expiryDateFormatted: formattedDate,
          templateName: 'gym_expiry_7_day_reminder',
          language: 'en_IN',
          header: 'Membership Renewal Reminder',
          footer: 'Sent by your gym',
          parameters,
          missingData,
          templateReadiness,
          sendReadiness,
          previewText,
          consentStatus: consent.consentStatus,
          consentAuthorized: consent.consentAuthorized,
          consentPhone: consent.consentPhone,
          consentSource: consent.consentSource,
          consentAt: consent.consentAt
        };
      };

      // 8. Verified 3-Day Template Builder (gym_expiry_3_day_reminder, language: en)
      const build3DayMemberPreview = (member: typeof candidateMembers[0], targetDate: string) => {
        const formattedDate = formatDisplayDate(targetDate);
        const planName = member.plan || 'Standard';
        const planRecord = membershipPlans.find(
          p => p.name.trim().toLowerCase() === planName.trim().toLowerCase()
        );
        const hasValidPrice = planRecord && typeof planRecord.price === 'number' && planRecord.price > 0;
        const renewalFee = hasValidPrice
          ? String(planRecord.price)
          : 'Data missing';

        const missingData: string[] = [];
        if (!hasValidPrice) missingData.push('Renewal Fee');
        if (gymContact === 'Data missing') missingData.push('Gym Contact Number');

        // Requirement 10: If Gym.phone is empty, show "Data missing" and mark the member NOT READY FOR SENDING
        const isTemplateReady = hasValidPrice && gymContact !== 'Data missing';
        const templateReadiness = isTemplateReady ? 'READY' : 'NOT READY FOR SENDING';

        const consent = evaluateMemberConsent(member);

        // Requirement 19 & 20: Separate template-data readiness from consent authorization.
        let sendReadiness = 'READY';
        if (!isTemplateReady) {
          sendReadiness = 'NOT READY FOR SENDING';
        } else if (!consent.consentAuthorized) {
          sendReadiness = 'NOT ELIGIBLE FOR SENDING';
        } else {
          sendReadiness = 'READY';
        }

        const parameters = [member.name, gymName, planName, formattedDate, renewalFee, gymContact];

        const previewText = `Hello ${member.name},

Your membership at ${gymName} expires on ${formattedDate}.

Your Membership Details:
Plan: ${planName}
Expiry Date: ${formattedDate}
Renewal Fee: Rs. ${renewalFee}

Please renew your membership before it expires to continue your workouts without interruption.

To renew, contact your gym at ${gymContact} or visit the reception.

We look forward to seeing you at the gym!`;

        return {
          id: member.id,
          name: member.name,
          phone: member.phone,
          plan: member.plan,
          status: member.status,
          expiryDate: targetDate,
          expiryDateFormatted: formattedDate,
          templateName: 'gym_expiry_3_day_reminder',
          language: 'en',
          header: 'Membership Expiring Soon',
          footer: 'Sent by your gym',
          parameters,
          missingData,
          templateReadiness,
          sendReadiness,
          previewText,
          consentStatus: consent.consentStatus,
          consentAuthorized: consent.consentAuthorized,
          consentPhone: consent.consentPhone,
          consentSource: consent.consentSource,
          consentAt: consent.consentAt
        };
      };

      // 9. Verified Expired Member Template Builder (gym_membership_expired_reminder, language: en)
      const buildExpiredMemberPreview = (member: typeof candidateMembers[0], targetDate: string) => {
        const formattedDate = formatDisplayDate(targetDate);
        const planName = member.plan || 'Standard';
        const planRecord = membershipPlans.find(
          p => p.name.trim().toLowerCase() === planName.trim().toLowerCase()
        );
        const hasValidPrice = planRecord && typeof planRecord.price === 'number' && planRecord.price > 0;
        const renewalFee = hasValidPrice
          ? String(planRecord.price)
          : 'Data missing';

        const missingData: string[] = [];
        if (!hasValidPrice) {
          missingData.push('Renewal Fee');
        }

        const isTemplateReady = hasValidPrice;
        const templateReadiness = isTemplateReady ? 'READY' : 'NOT READY FOR SENDING';

        const consent = evaluateMemberConsent(member);

        // Requirement 19 & 20: Separate template-data readiness from consent authorization.
        let sendReadiness = 'READY';
        if (!isTemplateReady) {
          sendReadiness = 'NOT READY FOR SENDING';
        } else if (!consent.consentAuthorized) {
          sendReadiness = 'NOT ELIGIBLE FOR SENDING';
        } else {
          sendReadiness = 'READY';
        }

        // Verified parameter order:
        // 1. Member name
        // 2. Current gym name
        // 3. Membership plan
        // 4. Formatted expiry date
        // 5. Actual renewal fee
        const parameters = [member.name, gymName, planName, formattedDate, renewalFee];

        const previewText = `Dear ${member.name},

Your membership at ${gymName} expired on ${formattedDate}.

Membership Plan: ${planName}
Renewal Fee: Rs. ${renewalFee}

Please renew your membership to continue enjoying our gym facilities. Contact your gym or visit the reception to complete your renewal.

If you have already renewed, kindly disregard this message.

Thank you for being part of our gym!`;

        return {
          id: member.id,
          name: member.name,
          phone: member.phone,
          plan: member.plan,
          status: member.status,
          expiryDate: targetDate,
          expiryDateFormatted: formattedDate,
          templateName: 'gym_membership_expired_reminder',
          language: 'en',
          header: 'None',
          footer: 'Sent by your gym',
          parameters,
          missingData,
          templateReadiness,
          sendReadiness,
          previewText,
          consentStatus: consent.consentStatus,
          consentAuthorized: consent.consentAuthorized,
          consentPhone: consent.consentPhone,
          consentSource: consent.consentSource,
          consentAt: consent.consentAt
        };
      };

      // 10. Completed Payments & MembershipCycles for Dues Calculation
      // Authoritative dues calculation:
      // - Outstanding balance: member.pending_dues
      // - MembershipCycle records: verified cycle financial records if present
      // - No cycle aggregation: do not invent amountPaid or planPrice for legacy members without cycles
      const candidateMembersWithDues = candidateMembers.filter(
        m => typeof m.pending_dues === 'number' && m.pending_dues > 0
      );
      const duesMemberIds = candidateMembersWithDues.map(m => m.id);

      const completedPayments = duesMemberIds.length > 0
        ? await prisma.payment.findMany({
            where: {
              gymId,
              memberId: { in: duesMemberIds },
              status: 'Completed'
            },
            orderBy: {
              date: 'asc'
            }
          })
        : [];

      const duesMemberCycles = duesMemberIds.length > 0
        ? await prisma.membershipCycle.findMany({
            where: {
              gymId,
              memberId: { in: duesMemberIds }
            },
            orderBy: {
              cycleNumber: 'desc'
            }
          })
        : [];

      // Verified Pending Dues Template Builder (gym_pending_dues_reminder, language: en)
      const buildPendingDuesMemberPreview = (member: typeof candidateMembersWithDues[0]) => {
        const planName = member.plan || 'Standard';
        const financials = calculatePendingDuesFinancials(member, duesMemberCycles, completedPayments);

        const missingData = [...financials.missingData];
        const isTemplateReady = financials.isReconciled;
        const templateReadiness = isTemplateReady ? 'READY' : 'NOT READY FOR SENDING';

        const consent = evaluateMemberConsent(member);

        // Requirement 19 & 20: Separate template-data readiness from consent authorization.
        let sendReadiness = 'READY';
        if (!isTemplateReady) {
          sendReadiness = 'NOT READY FOR SENDING';
        } else if (!consent.consentAuthorized) {
          sendReadiness = 'NOT ELIGIBLE FOR SENDING';
        } else {
          sendReadiness = 'READY';
        }

        // Verified parameter order for WhatsApp template gym_pending_dues_reminder:
        // 1. Member name
        // 2. Authenticated gym name
        // 3. Membership plan
        // 4. Actual fee for the relevant cycle
        // 5. Actual amount paid for that cycle
        // 6. Actual outstanding balance
        const parameters = [
          member.name,
          gymName,
          planName,
          financials.totalFeeStr,
          financials.amountPaidStr,
          financials.pendingDuesStr
        ];

        const previewText = `Hello Dear ${member.name},

This is a reminder that you have a pending payment at ${gymName}.

Membership Plan: ${planName}
Total Fee: Rs. ${financials.totalFeeStr}
Amount Paid: Rs. ${financials.amountPaidStr}
Pending Dues: Rs. ${financials.pendingDuesStr}

Please clear your outstanding balance at your earliest convenience.

Contact your gym or visit the reception to complete your payment.

If you have already paid, kindly disregard this reminder and contact your gym to update your records.

Thank you for your cooperation!`;

        const dueDateFormatted = member.due_date ? formatDisplayDate(member.due_date) : 'None recorded';

        return {
          id: member.id,
          name: member.name,
          phone: member.phone,
          plan: member.plan,
          status: member.status,
          expiryDate: member.expiry_date,
          expiryDateFormatted: formatDisplayDate(member.expiry_date),
          dueDate: member.due_date || null,
          dueDateFormatted,
          totalFee: financials.isReconciled ? financials.totalFee : 'Data missing / Needs review',
          amountPaid: financials.isReconciled ? financials.amountPaid : 'Data missing / Needs review',
          pendingDues: member.pending_dues,
          reconciliationStatus: financials.reconciliationStatus,
          templateName: 'gym_pending_dues_reminder',
          language: 'en',
          header: 'Pending Membership Payment',
          footer: 'Sent by your gym',
          parameters,
          missingData,
          templateReadiness,
          sendReadiness,
          previewText,
          consentStatus: consent.consentStatus,
          consentAuthorized: consent.consentAuthorized,
          consentPhone: consent.consentPhone,
          consentSource: consent.consentSource,
          consentAt: consent.consentAt
        };
      };

      // Stages are mutually exclusive calendar windows.
      const stageFor = (expiry: string) => expiryStage((expiry || '').slice(0, 10), today);
      const members7Day = candidateMembers.filter(m => stageFor(m.expiry_date) === '7-day')
        .map(m => build7DayMemberPreview(m, m.expiry_date.slice(0, 10)));
      const members3Day = candidateMembers.filter(m => stageFor(m.expiry_date) === '3-day')
        .map(m => build3DayMemberPreview(m, m.expiry_date.slice(0, 10)));
      const membersExpired = candidateMembers.filter(m => stageFor(m.expiry_date) === 'expired')
        .map(m => buildExpiredMemberPreview(m, m.expiry_date.slice(0, 10)));

      const membersPendingDues = candidateMembersWithDues.map(m => buildPendingDuesMemberPreview(m));

      return res.json({
        success: true,
        timezone,
        today,
        targetDate7Days,
        targetDate3Days,
        targetDateExpired,
        groups: {
          sevenDay: {
            type: '7-day',
            targetExpiryDate: targetDate7Days,
            targetExpiryDateFormatted: formatDisplayDate(targetDate7Days),
            daysRemaining: 7,
            configActive: is7DayActive,
            configLabel: is7DayActive ? 'Saved: Enabled' : 'Preference Disabled',
            isConfigured: true,
            templateName: 'gym_expiry_7_day_reminder',
            language: 'en_IN',
            header: 'Membership Renewal Reminder',
            footer: 'Sent by your gym',
            parameterOrder: [
              '1. Member name',
              '2. Current gym name',
              '3. Membership plan',
              '4. Formatted expiry date'
            ],
            count: members7Day.length,
            members: members7Day
          },
          threeDay: {
            type: '3-day',
            targetExpiryDate: targetDate3Days,
            targetExpiryDateFormatted: formatDisplayDate(targetDate3Days),
            daysRemaining: 3,
            configActive: is3DayActive,
            configLabel: is3DayActive ? 'Saved: Enabled' : 'Preference Disabled',
            isConfigured: true,
            templateName: 'gym_expiry_3_day_reminder',
            language: 'en',
            header: 'Membership Expiring Soon',
            footer: 'Sent by your gym',
            parameterOrder: [
              '1. Member name',
              '2. Current gym name',
              '3. Membership plan',
              '4. Formatted expiry date',
              '5. Actual renewal fee',
              '6. Current gym contact number'
            ],
            count: members3Day.length,
            members: members3Day
          },
          expired: {
            type: 'expired',
            targetExpiryDate: targetDateExpired,
            targetExpiryDateFormatted: formatDisplayDate(targetDateExpired),
            daysRemaining: -1,
            // Phase A4.4C: Independent saved preference for expired memberships
            configActive: isExpiredActive,
            configLabel: isExpiredActive ? 'Saved: Enabled' : 'Preference Disabled',
            isConfigured: true,
            templateName: 'gym_membership_expired_reminder',
            language: 'en',
            header: 'None',
            footer: 'Sent by your gym',
            parameterOrder: [
              '1. Member name',
              '2. Current gym name',
              '3. Membership plan',
              '4. Formatted expiry date',
              '5. Actual renewal fee'
            ],
            count: membersExpired.length,
            members: membersExpired
          },
          pendingDues: {
            type: 'pending-dues',
            targetExpiryDate: '',
            targetExpiryDateFormatted: 'Active Outstanding Dues',
            daysRemaining: 0,
            // Phase A4.4C: Independent saved preference for pending dues
            configActive: isPendingDuesActive,
            configLabel: isPendingDuesActive ? 'Saved: Enabled' : 'Preference Disabled',
            preferenceNote: 'Saved preference only. No background automation is active.',
            isConfigured: true,
            templateName: 'gym_pending_dues_reminder',
            language: 'en',
            header: 'Pending Membership Payment',
            footer: 'Sent by your gym',
            parameterOrder: [
              '1. Member name',
              '2. Authenticated gym name',
              '3. Membership plan',
              '4. Actual fee for the relevant cycle',
              '5. Actual amount paid for that cycle',
              '6. Actual outstanding balance'
            ],
            count: membersPendingDues.length,
            members: membersPendingDues
          }
        }
      });
    } catch (error: any) {
      console.error('Error calculating reminder preview:', error);
      res.status(500).json({ error: 'Failed to generate reminder preview' });
    }
  });

  // Phase A5.28C: Authoritative Expired Member Follow-Up Check Action
  app.post('/api/reminders/reactivation/check', authenticateToken, async (req, res) => {
    try {
      const allowedRoles = ['admin', 'owner', 'super_admin'];
      if (!req.user || !allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Access denied. Gym administration role required.' });
      }
      if (!req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }
      const result = await evaluateReactivationRemindersForGym(req.user.gymId, { prisma });
      const incomplete = result.failedCycles > 0 || result.unresolvedCycles > 0 || result.candidatesLimited;
      return res.status(automationJobHttpStatus({ incomplete })).json(result);
    } catch {
      console.error('Error evaluating reactivation reminders.');
      res.status(500).json({ error: 'Failed to evaluate reactivation reminders' });
    }
  });

  // Phase A5.28C4: Secure Scheduled All-Gym Reactivation Job
  app.post('/api/internal/jobs/reactivation', async (req, res) => {
    const authHeader = req.headers.authorization;
    const authResult = validateInternalCronAuth(authHeader);
    if (!authResult.authorized) {
      return res.status(authResult.status).json({ error: authResult.error });
    }

    try {
      const job = await databaseJobCoordinator.run('reactivation', () =>
        evaluateReactivationForAllEnabledGyms({ prisma }),
      value => value.gymsFailed > 0 || value.totalFailedCycles > 0 || value.totalUnresolvedCycles > 0 ||
        value.gymsLimited || value.candidateLimitedGyms > 0);
      if (!job.acquired) return res.status(409).json({ error: 'Reactivation job is already running' });
      const incomplete = job.leaseLost || job.value.gymsFailed > 0 || job.value.totalFailedCycles > 0 ||
        job.value.totalUnresolvedCycles > 0 ||
        job.value.gymsLimited || job.value.candidateLimitedGyms > 0;
      return res.status(automationJobHttpStatus({ incomplete })).json(job.value);
    } catch (error: any) {
      console.error('[Internal Reactivation Job Error].');
      return res.status(500).json({ error: 'Internal automation job failed' });
    }
  });

  // Phase A5.28C4: Explicit GET rejection (Must NOT execute job)
  app.get('/api/internal/jobs/reactivation', (_req, res) => {
    return res.status(405).json({ error: 'Method Not Allowed. Use POST with Bearer token.' });
  });

  // Authenticated daily dispatcher for expiry and pending dues notifications.
  // The existing workflow is intentionally not changed; production scheduling
  // requires a separately reviewed deployment/configuration step.
  app.post('/api/internal/jobs/member-notifications', async (req, res) => {
    const authResult = validateInternalCronAuth(req.headers.authorization);
    if (!authResult.authorized) {
      return res.status(authResult.status).json({ error: authResult.error });
    }
    if (!isWhatsAppLiveSendEnabled() || !isWhatsAppSharedProviderEnabled()) {
      return res.status(503).json({ error: 'WhatsApp sending is disabled' });
    }
    try {
      const gymCursor = 'member-notifications:gyms';
      const gymPage = await readKeysetPage(prisma, gymCursor, 50,
        (after, take) => prisma.gym.findMany({
          where: {
            status: 'active',
            reminderConfigs: { some: { type: { in: ['7-day', '3-day', 'expired', 'pending-dues'] }, is_active: true } },
            ...(after ? { id: { gt: after } } : {}),
          },
          select: { id: true }, orderBy: { id: 'asc' }, take,
        }));
      const gymIds = gymPage.items.map(gym => gym.id);
      const job = await databaseJobCoordinator.run('member-notifications', async () => {
        const aggregate = await runAcrossGyms(gymIds, gymId => productionAutomations.runMemberNotifications(
          gymId, new Date(), 'Asia/Kolkata'
        ).finally(() => advanceKeysetCursor(prisma, gymCursor, gymId)));
        return {
          gymsChecked: aggregate.results.length,
          failedGyms: aggregate.failedGyms,
          gymsLimited: gymPage.hasMore || aggregate.truncated,
          candidatesLimitedGyms: aggregate.results.filter(result => result.value?.candidatesLimited).length,
          results: aggregate.results.map(result => result.failed
            ? { gymId: result.gymId, failed: true }
            : { gymId: result.gymId, failed: false, counts: result.value }),
        };
      }, value => value.failedGyms > 0 || value.gymsLimited || value.candidatesLimitedGyms > 0 ||
        value.results.some(result => {
          if (result.failed || !result.counts) return result.failed;
          const counts = result.counts as Record<string, { failed: number; unresolved: number }>;
          return Object.values(counts).some(count => count.failed > 0 || count.unresolved > 0);
        }));
      if (!job.acquired) return res.status(409).json({ error: 'Member notification job is already running' });
      const unresolved = job.value.results.some(result => {
        if (result.failed || typeof result.counts !== 'object' || !result.counts) return false;
        const counts = result.counts as Record<string, { failed: number; unresolved: number }>;
        return Object.values(counts).some(count => count.failed > 0 || count.unresolved > 0);
      });
      const incomplete = job.leaseLost || job.value.failedGyms > 0 || unresolved || job.value.gymsLimited || job.value.candidatesLimitedGyms > 0;
      return res.status(automationJobHttpStatus({ incomplete })).json(job.value);
    } catch (error) {
      console.error('[Internal Member Notification Job Error].');
      return res.status(500).json({ error: 'Internal automation job failed' });
    }
  });

  app.get('/api/internal/jobs/member-notifications', (_req, res) => {
    return res.status(405).json({ error: 'Method Not Allowed. Use POST with Bearer token.' });
  });

  // Durable payment receipt recovery endpoint. It is not added to a workflow by this change.
  app.post('/api/internal/jobs/payment-receipts', async (req, res) => {
    const authResult = validateInternalCronAuth(req.headers.authorization);
    if (!authResult.authorized) return res.status(authResult.status).json({ error: authResult.error });
    if (!isWhatsAppLiveSendEnabled() || !isWhatsAppSharedProviderEnabled()) {
      return res.status(503).json({ error: 'WhatsApp sending or provider configuration is disabled' });
    }
    try {
      const job = await databaseJobCoordinator.run('payment-receipts', () =>
        productionAutomations.recoverPaymentReceipts(50),
      value => value.failed > 0 || value.unresolved > 0 || value.backfillLimited);
      if (!job.acquired) return res.status(409).json({ error: 'Payment receipt recovery is already running' });
      return res.status(automationJobHttpStatus({ incomplete: job.leaseLost || job.value.failed > 0 || job.value.unresolved > 0 || job.value.backfillLimited }))
        .json(job.value);
    } catch {
      return res.status(500).json({ error: 'Payment receipt recovery failed' });
    }
  });

  app.get('/api/internal/jobs/status', async (req, res) => {
    const authResult = validateInternalCronAuth(req.headers.authorization);
    if (!authResult.authorized) return res.status(authResult.status).json({ error: authResult.error });
    try {
      const keys = ['reactivation', 'member-notifications', 'payment-receipts'];
      const rows = await prisma.automationJobRun.findMany({
        where: { jobKey: { in: keys } },
        orderBy: { startedAt: 'desc' }, take: 100,
        select: { jobKey: true, status: true, startedAt: true, finishedAt: true, failureReason: true },
      });
      const jobs = keys.map(jobKey => {
        const history = rows.filter(row => row.jobKey === jobKey);
        return {
          jobKey,
          lastRun: history[0] ? { status: history[0].status, startedAt: history[0].startedAt, finishedAt: history[0].finishedAt } : null,
          lastSuccessAt: history.find(row => row.status === 'SUCCEEDED')?.finishedAt || null,
          lastFailureAt: history.find(row => ['FAILED', 'PARTIAL'].includes(row.status))?.finishedAt || null,
          lastFailureReason: history.find(row => ['FAILED', 'PARTIAL'].includes(row.status))?.failureReason || null,
        };
      });
      return res.json({ jobs });
    } catch {
      return res.status(500).json({ error: 'Unable to load automation job history' });
    }
  });

  app.get('/api/internal/jobs/payment-receipts', (_req, res) => {
    return res.status(405).json({ error: 'Method Not Allowed. Use POST with Bearer token.' });
  });

  app.use('/api/automation', createWhatsAppReconciliationRouter(prisma, authenticateToken));

  // Helper: Mask phone numbers for dry-run evaluation outputs
  function maskPhoneNumber(phone?: string | null): string {
    if (!phone) return 'Unknown';
    const trimmed = phone.trim();
    if (trimmed.length <= 4) return '****';
    const prefix = trimmed.slice(0, 3);
    const suffix = trimmed.slice(-2);
    const maskedLength = Math.max(3, trimmed.length - 5);
    return `${prefix}${'*'.repeat(maskedLength)}${suffix}`;
  }

  // Phase A4.5A: Manual, Read-Only Automation Evaluation Engine
  app.post('/api/automation/dry-run', authenticateToken, async (req, res) => {
    try {
      // 1. Role Authorization: Only gym administrators and owners may execute dry-runs
      const allowedRoles = ['admin', 'owner', 'super_admin'];
      if (!req.user || !allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Access denied. Gym administration role required.' });
      }

      // 2. Strict Tenant Scoping: Derive gymId strictly from session
      if (!req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      const gymId = req.user.gymId;

      // 3. Fetch gym details for tenant branding & active verification
      const gym = await prisma.gym.findUnique({
        where: { id: gymId },
        select: { id: true, name: true, phone: true, status: true }
      });

      if (!gym) {
        return res.status(404).json({ error: 'Gym not found.' });
      }

      const isGymActive = gym.status === 'active';
      const gymName = gym.name || 'Your Gym';
      const timezone = process.env.GYM_TIMEZONE || 'Asia/Kolkata';

      // 4. Calculate calendar dates in gym's applicable timezone
      const today = getGymTimezoneTodayString(timezone);
      const targetDate7Days = addCalendarDays(today, 7);
      const targetDate3Days = addCalendarDays(today, 3);
      const targetDateExpired = addCalendarDays(today, -1); // Exactly yesterday window

      // 5. Fetch saved ReminderConfigs
      const configs = await prisma.reminderConfig.findMany({
        where: {
          gymId,
          type: { in: ['7-day', '3-day', 'expired', 'pending-dues'] }
        }
      });

      const config7 = configs.find(c => c.type === '7-day');
      const config3 = configs.find(c => c.type === '3-day');
      const configExpired = configs.find(c => c.type === 'expired');
      const configPendingDues = configs.find(c => c.type === 'pending-dues');

      const is7DayActive = config7 ? config7.is_active : true;
      const is3DayActive = config3 ? config3.is_active : true;
      const isExpiredActive = configExpired ? configExpired.is_active : false;
      const isPendingDuesActive = configPendingDues ? configPendingDues.is_active : false;

      // 6. Active Membership Plans for pricing resolution
      const membershipPlans = await prisma.membershipPlan.findMany({
        where: { gymId, isActive: true }
      });

      // 7. Gym contact verification
      const rawGymPhone = gym.phone?.trim();
      const hasGymPhone = Boolean(rawGymPhone && rawGymPhone.length >= 7);
      const gymContact = hasGymPhone ? rawGymPhone! : 'Data missing';

      // 8. Fetch candidate members (tenant-isolated, exclude suspended/cancelled/inactive)
      const candidateMembers = await prisma.member.findMany({
        where: {
          gymId,
          archivedAt: null,
          status: { notIn: ['Suspended', 'Cancelled', 'Inactive'] }
        },
        select: {
          id: true,
          name: true,
          phone: true,
          plan: true,
          status: true,
          start_date: true,
          expiry_date: true,
          pending_dues: true,
          due_date: true,
          whatsappConsentStatus: true,
          whatsappConsentAt: true,
          whatsappConsentSource: true,
          whatsappConsentWithdrawnAt: true,
          whatsappConsentPhone: true
        },
        orderBy: { expiry_date: 'asc' }
      });

      // 9. Duplicate Prevention Audit: Fetch existing message history for all candidate members
      const candidateIds = candidateMembers.map(m => m.id);
      const priorMessages = candidateIds.length > 0
        ? await prisma.message.findMany({
            where: {
              gymId,
              memberId: { in: candidateIds }
            },
            select: {
              id: true,
              memberId: true,
              type: true,
              templateName: true,
              status: true,
              provider: true,
              providerMessageId: true,
              providerStatus: true,
              sent_at: true,
              deliveredAt: true,
              createdAt: true,
              reminderDispatches: { select: {
                cycleId: true, memberId: true, gymId: true,
                cycle: { select: { memberId: true, gymId: true } }
              } }
            }
          })
        : [];

      // Resolve the latest cycle for expiry intents. Never associate a renewed
      // member with an older cycle merely because its expiry date matches.
      const expiryCycles = candidateIds.length ? await prisma.membershipCycle.findMany({
        where: { gymId, memberId: { in: candidateIds } },
        select: { id: true, memberId: true, expiryDate: true, cycleNumber: true },
        orderBy: { cycleNumber: 'desc' }
      }) : [];
      const latestCycleByMember = new Map<string, typeof expiryCycles[number]>();
      for (const cycle of expiryCycles) {
        if (!latestCycleByMember.has(cycle.memberId)) latestCycleByMember.set(cycle.memberId, cycle);
      }
      const expiryIntentKeys = expiryCycles.flatMap(cycle =>
        (['7-day', '3-day', 'expired'] as const).map(stage => expiryIntentKey(stage, cycle.id)));
      const expiryIntents = expiryIntentKeys.length ? await prisma.reminderDispatch.findMany({
        where: { gymId, logicalIntentKey: { in: expiryIntentKeys } },
        select: { logicalIntentKey: true, status: true, providerStatus: true,
          providerMessageId: true, attemptCount: true, maxAttempts: true }
      }) : [];
      const expiryIntentByKey = new Map(expiryIntents.map(intent => [intent.logicalIntentKey, intent]));

      // 10. Completed Payments for Dues Calculation
      const candidateMembersWithDues = candidateMembers.filter(
        m => typeof m.pending_dues === 'number' && m.pending_dues > 0
      );
      const duesMemberIds = candidateMembersWithDues.map(m => m.id);

      const completedPayments = duesMemberIds.length > 0
        ? await prisma.payment.findMany({
            where: {
              gymId,
              memberId: { in: duesMemberIds },
              status: 'Completed'
            },
            orderBy: { date: 'asc' }
          })
        : [];

      const duesMemberCycles = duesMemberIds.length > 0
        ? await prisma.membershipCycle.findMany({
            where: {
              gymId,
              memberId: { in: duesMemberIds }
            },
            orderBy: { cycleNumber: 'desc' }
          })
        : [];

      // Helper: Consent verification
      const evaluateConsent = (member: typeof candidateMembers[0]) => {
        const normPhone = normalizeIndianMobile(member.phone);
        const rawStatus = member.whatsappConsentStatus || 'UNVERIFIED';

        let status: 'Consent Verified' | 'Consent Not Verified' | 'Opted Out' = 'Consent Not Verified';
        let isAuthorized = false;
        let phoneMatch = false;

        if (rawStatus === 'CONSENTED') {
          phoneMatch = Boolean(normPhone && member.whatsappConsentPhone && member.whatsappConsentPhone === normPhone);
          if (phoneMatch) {
            status = 'Consent Verified';
            isAuthorized = true;
          } else {
            status = 'Consent Not Verified';
            isAuthorized = false;
          }
        } else if (rawStatus === 'OPTED_OUT') {
          status = 'Opted Out';
          isAuthorized = false;
        } else {
          status = 'Consent Not Verified';
          isAuthorized = false;
        }

        return {
          status,
          isAuthorized,
          rawStatus,
          source: member.whatsappConsentSource || null,
          phoneMatch,
          normPhone
        };
      };

      // Phase A4.5B Helper: Identify whether a message record represents a verified Meta WhatsApp dispatch
      const isVerifiedMetaDispatch = (msg: typeof priorMessages[0]): boolean => {
        // 1. Must have provider 'meta'
        if (msg.provider !== 'meta') return false;

        // 2. Must have valid providerMessageId (e.g. wamid...)
        if (!msg.providerMessageId || typeof msg.providerMessageId !== 'string' || !msg.providerMessageId.trim()) {
          return false;
        }

        // 3. Must not be an internal draft, recorded-only, or failed record
        const normStatus = (msg.status || '').toUpperCase();
        if (normStatus === 'RECORDED / NOT SENT' || normStatus === 'RECORDED') return false;
        if (normStatus === 'FAILED') return false;

        const normProviderStatus = (msg.providerStatus || '').toLowerCase();
        const hasDelivered = Boolean(msg.deliveredAt);
        const hasSentOrDeliveredStatus = normStatus === 'SENT' || normStatus === 'DELIVERED';
        const hasSentOrDeliveredProvider = normProviderStatus === 'sent' || normProviderStatus === 'delivered';

        return hasSentOrDeliveredStatus || hasSentOrDeliveredProvider || hasDelivered;
      };

      // Phase A4.5B: Cycle-aware duplicate prevention audit using reliable Meta provider metadata
      const auditDuplicateRisk = (
        member: typeof candidateMembers[0],
        templateName: string,
        reminderType: string
      ) => {
        // 1. Calculate the start date of the member's current membership cycle
        const planName = member.plan || 'Standard';
        const durationMonths = planName === 'Quarterly' ? 3 : planName === 'Half-Yearly' ? 6 : planName === 'Annual' ? 12 : 1;
        const cycleStartDate = calculateCycleStartDate(member.expiry_date, durationMonths, member.start_date);

        // 2. Filter only genuine verified Meta dispatches matching this template or reminder type
        const matches = priorMessages.filter(msg => {
          if (msg.memberId !== member.id) return false;
          const matchesTemplate = (msg.templateName && msg.templateName === templateName) ||
                                  (msg.type && msg.type === reminderType);
          if (!matchesTemplate) return false;
          return isVerifiedMetaDispatch(msg);
        });

        // A linked cycle is authoritative. Dates alone cannot identify a renewal.
        const cycle = latestCycleByMember.get(member.id);
        const cycleId = cycle
          ? resolveCurrentExpiryCycle([cycle], member.expiry_date || '')?.id ?? null : null;
        const expiryType = reminderType === '7-day' || reminderType === '3-day' || reminderType === 'expired'
          ? reminderType : null;
        const intentKey = expiryType && cycleId ? expiryIntentKey(expiryType, cycleId) : null;
        const intent = intentKey ? expiryIntentByKey.get(intentKey) : undefined;
        const currentCycleSends: typeof matches = [];
        const olderCycleSends: typeof matches = [];
        const unknownCycleSends: typeof matches = [];
        for (const msg of matches) {
          const linkedCycle = messageCycleIdentity(msg.reminderDispatches, member.id, gymId);
          if (!linkedCycle || !cycleId) unknownCycleSends.push(msg);
          else if (linkedCycle === cycleId) currentCycleSends.push(msg);
          else olderCycleSends.push(msg);
        }
        let unresolvedCurrentCycle = false;
        let unknownUnresolved = false;
        for (const msg of priorMessages) {
          if (msg.memberId !== member.id ||
              (msg.templateName !== templateName && msg.type !== reminderType)) continue;
          const provider = (msg.providerStatus || '').toLowerCase();
          if (provider === 'test_mode' ||
              (msg.status.toUpperCase() !== 'QUEUED' && !['unknown', 'unknown_outcome'].includes(provider))) continue;
          const linkedCycle = messageCycleIdentity(msg.reminderDispatches, member.id, gymId);
          if (!linkedCycle || !cycleId) unknownUnresolved = true;
          else if (linkedCycle === cycleId) unresolvedCurrentCycle = true;
        }
        const requiresCycleReview = unknownCycleSends.length > 0 || unknownUnresolved;
        const isCurrentCycleDuplicate = currentCycleSends.length > 0 ||
          unresolvedCurrentCycle || Boolean(intent && expiryIntentBlocks(intent));
        const dates = (rows: typeof matches) => rows.map(m => m.sent_at?.slice(0, 10) || 'Unknown').slice(0, 3);
        const currentSendDates = dates(currentCycleSends);
        const olderSendDates = dates(olderCycleSends);
        const warning = requiresCycleReview ? 'Historical message cycle is unknown; review before sending'
          : isCurrentCycleDuplicate ? 'Current cycle already sent or has an existing intent'
          : null;
        const cycleRiskNote = olderCycleSends.length
          ? 'A linked send belongs to an older membership cycle' : null;
        return {
          hasPriorSend: currentCycleSends.length > 0,
          isCurrentCycleDuplicate, requiresCycleReview, cycleId, intentKey,
          hasOlderCycleSend: olderCycleSends.length > 0,
          priorSendCount: currentCycleSends.length,
          olderCycleSendCount: olderCycleSends.length,
          unknownCycleSendCount: unknownCycleSends.length,
          warning, cycleRiskNote, priorSendDates: currentSendDates,
          olderSendDates, cycleStartDate
        };
      };

      // 11. Evaluate 7-Day Expiry Reminder Candidates
      const template7Day = 'gym_expiry_7_day_reminder';
      const qualifying7Day = candidateMembers.filter(m => {
        return expiryStage((m.expiry_date || '').slice(0, 10), today) === '7-day';
      });

      const warnings7Day: string[] = [];
      if (!isGymActive) warnings7Day.push('Gym account is inactive.');
      if (!is7DayActive) warnings7Day.push('7-Day reminder preference is currently disabled in gym configuration.');

      const duplicateWarnings7Day: string[] = [];

      const evaluated7Day = qualifying7Day.map(member => {
        const blockReasons: string[] = [];
        const missingFields: string[] = [];

        if (!isGymActive) blockReasons.push('Gym account is inactive');
        if (!is7DayActive) blockReasons.push('7-Day reminder preference is disabled in gym settings');

        // Phase A4.5B Check 1: Exclude suspended/cancelled/inactive members; allow Active & Expiring Soon
        const excludedStatuses = ['Suspended', 'Cancelled', 'Inactive'];
        if (excludedStatuses.includes(member.status)) {
          blockReasons.push(`Member status is '${member.status}' (Suspended, Cancelled, and Inactive members are excluded)`);
        } else if (member.status === 'Expired') {
          blockReasons.push(`Member status is 'Expired' for upcoming expiry reminder`);
        }

        const consent = evaluateConsent(member);
        if (consent.rawStatus === 'OPTED_OUT') {
          blockReasons.push('Member has opted out of WhatsApp notifications');
        } else if (consent.rawStatus !== 'CONSENTED') {
          blockReasons.push('WhatsApp consent is UNVERIFIED');
        } else if (!consent.normPhone) {
          blockReasons.push('Invalid or un-normalizable primary phone number');
        } else if (!consent.phoneMatch) {
          blockReasons.push('Primary phone changed after consent; consent invalidated');
        }

        const formattedDate = formatDisplayDate(member.expiry_date.slice(0, 10));
        const planName = member.plan || 'Standard';
        const parameters = [member.name, gymName, planName, formattedDate];

        // Phase A4.5B Check 2: Cycle-aware duplicate audit
        const dupRisk = auditDuplicateRisk(member, template7Day, '7-day');
        if (dupRisk.requiresCycleReview) blockReasons.push('Historical message cycle requires review');
        if (!dupRisk.cycleId) blockReasons.push('Current membership cycle could not be resolved');
        if (dupRisk.isCurrentCycleDuplicate) {
          blockReasons.push(`Existing ${template7Day} send or unresolved intent blocks another dispatch`);
          duplicateWarnings7Day.push(`Member ${member.name} (${maskPhoneNumber(member.phone)}): ${dupRisk.warning}`);
        } else if (dupRisk.hasOlderCycleSend) {
          duplicateWarnings7Day.push(
            `Member ${member.name} (${maskPhoneNumber(member.phone)}): Prior send in older cycle on ${dupRisk.olderSendDates.join(', ')}. Current cycle not blocked; lack of cycle UUID reported as dispatch risk.`
          );
        }

        const eligibilityStatus = blockReasons.length === 0 ? 'ELIGIBLE' : 'BLOCKED';

        return {
          memberId: member.id,
          memberName: member.name,
          maskedPhone: maskPhoneNumber(member.phone),
          plan: planName,
          status: member.status,
          eligibilityStatus: eligibilityStatus as 'ELIGIBLE' | 'BLOCKED',
          blockReasons,
          consent: {
            status: consent.status,
            isAuthorized: consent.isAuthorized,
            rawStatus: consent.rawStatus,
            source: consent.source,
            phoneMatch: consent.phoneMatch
          },
          templateData: {
            isReady: missingFields.length === 0,
            missingFields,
            parameters
          },
          duplicateRisk: dupRisk,
          details: {
            expiryDate: member.expiry_date.slice(0, 10),
            expiryDateFormatted: formattedDate
          }
        };
      });

      // 12. Evaluate 3-Day Expiry Reminder Candidates
      const template3Day = 'gym_expiry_3_day_reminder';
      const qualifying3Day = candidateMembers.filter(m => {
        return expiryStage((m.expiry_date || '').slice(0, 10), today) === '3-day';
      });

      const warnings3Day: string[] = [];
      if (!isGymActive) warnings3Day.push('Gym account is inactive.');
      if (!is3DayActive) warnings3Day.push('3-Day reminder preference is currently disabled in gym configuration.');
      if (!hasGymPhone) warnings3Day.push('Gym contact number is missing from gym profile (required by template parameter 6).');

      const duplicateWarnings3Day: string[] = [];

      const evaluated3Day = qualifying3Day.map(member => {
        const blockReasons: string[] = [];
        const missingFields: string[] = [];

        if (!isGymActive) blockReasons.push('Gym account is inactive');
        if (!is3DayActive) blockReasons.push('3-Day reminder preference is disabled in gym settings');

        // Phase A4.5B Check 1: Exclude suspended/cancelled/inactive members; allow Active & Expiring Soon
        const excludedStatuses = ['Suspended', 'Cancelled', 'Inactive'];
        if (excludedStatuses.includes(member.status)) {
          blockReasons.push(`Member status is '${member.status}' (Suspended, Cancelled, and Inactive members are excluded)`);
        } else if (member.status === 'Expired') {
          blockReasons.push(`Member status is 'Expired' for upcoming expiry reminder`);
        }

        const consent = evaluateConsent(member);
        if (consent.rawStatus === 'OPTED_OUT') {
          blockReasons.push('Member has opted out of WhatsApp notifications');
        } else if (consent.rawStatus !== 'CONSENTED') {
          blockReasons.push('WhatsApp consent is UNVERIFIED');
        } else if (!consent.normPhone) {
          blockReasons.push('Invalid or un-normalizable primary phone number');
        } else if (!consent.phoneMatch) {
          blockReasons.push('Primary phone changed after consent; consent invalidated');
        }

        const planName = member.plan || 'Standard';
        const planRecord = membershipPlans.find(
          p => p.name.trim().toLowerCase() === planName.trim().toLowerCase()
        );
        const hasValidPrice = planRecord && typeof planRecord.price === 'number' && planRecord.price > 0;
        const renewalFee = hasValidPrice ? String(planRecord.price) : 'Data missing';

        if (!hasValidPrice) {
          missingFields.push('Renewal Fee');
          blockReasons.push(`Missing renewal fee for plan '${planName}'`);
        }
        if (!hasGymPhone) {
          missingFields.push('Gym Contact Number');
          blockReasons.push('Missing gym contact phone number in gym profile');
        }

        const formattedDate = formatDisplayDate(member.expiry_date.slice(0, 10));
        const parameters = [member.name, gymName, planName, formattedDate, renewalFee, gymContact];

        // Phase A4.5B Check 2: Cycle-aware duplicate audit
        const dupRisk = auditDuplicateRisk(member, template3Day, '3-day');
        if (dupRisk.requiresCycleReview) blockReasons.push('Historical message cycle requires review');
        if (!dupRisk.cycleId) blockReasons.push('Current membership cycle could not be resolved');
        if (dupRisk.isCurrentCycleDuplicate) {
          blockReasons.push(`Existing ${template3Day} send or unresolved intent blocks another dispatch`);
          duplicateWarnings3Day.push(`Member ${member.name} (${maskPhoneNumber(member.phone)}): ${dupRisk.warning}`);
        } else if (dupRisk.hasOlderCycleSend) {
          duplicateWarnings3Day.push(
            `Member ${member.name} (${maskPhoneNumber(member.phone)}): Prior send in older cycle on ${dupRisk.olderSendDates.join(', ')}. Current cycle not blocked; lack of cycle UUID reported as dispatch risk.`
          );
        }

        const eligibilityStatus = blockReasons.length === 0 ? 'ELIGIBLE' : 'BLOCKED';

        return {
          memberId: member.id,
          memberName: member.name,
          maskedPhone: maskPhoneNumber(member.phone),
          plan: planName,
          status: member.status,
          eligibilityStatus: eligibilityStatus as 'ELIGIBLE' | 'BLOCKED',
          blockReasons,
          consent: {
            status: consent.status,
            isAuthorized: consent.isAuthorized,
            rawStatus: consent.rawStatus,
            source: consent.source,
            phoneMatch: consent.phoneMatch
          },
          templateData: {
            isReady: missingFields.length === 0,
            missingFields,
            parameters
          },
          duplicateRisk: dupRisk,
          details: {
            expiryDate: member.expiry_date.slice(0, 10),
            expiryDateFormatted: formattedDate,
            renewalFee: hasValidPrice ? planRecord.price : 'Data missing',
            gymContact
          }
        };
      });

      // 13. Evaluate Expired Yesterday Candidates (strictly yesterday-only window)
      const templateExpired = 'gym_membership_expired_reminder';
      const qualifyingExpired = candidateMembers.filter(m => {
        return expiryStage((m.expiry_date || '').slice(0, 10), today) === 'expired';
      });

      const warningsExpired: string[] = [];
      if (!isGymActive) warningsExpired.push('Gym account is inactive.');
      if (!isExpiredActive) warningsExpired.push('Expired reminder preference is currently disabled in gym configuration.');

      const duplicateWarningsExpired: string[] = [];

      const evaluatedExpired = qualifyingExpired.map(member => {
        const blockReasons: string[] = [];
        const missingFields: string[] = [];

        if (!isGymActive) blockReasons.push('Gym account is inactive');
        if (!isExpiredActive) blockReasons.push('Expired reminder preference is disabled in gym settings');

        // Phase A4.5B Check 1: Exclude suspended/cancelled/inactive members; Expired & Active/Expiring Soon permitted
        const excludedStatuses = ['Suspended', 'Cancelled', 'Inactive'];
        if (excludedStatuses.includes(member.status)) {
          blockReasons.push(`Member status is '${member.status}' (Suspended, Cancelled, and Inactive members are excluded)`);
        }

        const consent = evaluateConsent(member);
        if (consent.rawStatus === 'OPTED_OUT') {
          blockReasons.push('Member has opted out of WhatsApp notifications');
        } else if (consent.rawStatus !== 'CONSENTED') {
          blockReasons.push('WhatsApp consent is UNVERIFIED');
        } else if (!consent.normPhone) {
          blockReasons.push('Invalid or un-normalizable primary phone number');
        } else if (!consent.phoneMatch) {
          blockReasons.push('Primary phone changed after consent; consent invalidated');
        }

        const planName = member.plan || 'Standard';
        const planRecord = membershipPlans.find(
          p => p.name.trim().toLowerCase() === planName.trim().toLowerCase()
        );
        const hasValidPrice = planRecord && typeof planRecord.price === 'number' && planRecord.price > 0;
        const renewalFee = hasValidPrice ? String(planRecord.price) : 'Data missing';

        if (!hasValidPrice) {
          missingFields.push('Renewal Fee');
          blockReasons.push(`Missing renewal fee for plan '${planName}'`);
        }

        const formattedDate = formatDisplayDate(member.expiry_date.slice(0, 10));
        const parameters = [member.name, gymName, planName, formattedDate, renewalFee];

        // Phase A4.5B Check 2: Cycle-aware duplicate audit
        const dupRisk = auditDuplicateRisk(member, templateExpired, 'expired');
        if (dupRisk.requiresCycleReview) blockReasons.push('Historical message cycle requires review');
        if (!dupRisk.cycleId) blockReasons.push('Current membership cycle could not be resolved');
        if (dupRisk.isCurrentCycleDuplicate) {
          blockReasons.push(`Existing ${templateExpired} send or unresolved intent blocks another dispatch`);
          duplicateWarningsExpired.push(`Member ${member.name} (${maskPhoneNumber(member.phone)}): ${dupRisk.warning}`);
        } else if (dupRisk.hasOlderCycleSend) {
          duplicateWarningsExpired.push(
            `Member ${member.name} (${maskPhoneNumber(member.phone)}): Prior send in older cycle on ${dupRisk.olderSendDates.join(', ')}. Current cycle not blocked; lack of cycle UUID reported as dispatch risk.`
          );
        }

        const eligibilityStatus = blockReasons.length === 0 ? 'ELIGIBLE' : 'BLOCKED';

        return {
          memberId: member.id,
          memberName: member.name,
          maskedPhone: maskPhoneNumber(member.phone),
          plan: planName,
          status: member.status,
          eligibilityStatus: eligibilityStatus as 'ELIGIBLE' | 'BLOCKED',
          blockReasons,
          consent: {
            status: consent.status,
            isAuthorized: consent.isAuthorized,
            rawStatus: consent.rawStatus,
            source: consent.source,
            phoneMatch: consent.phoneMatch
          },
          templateData: {
            isReady: missingFields.length === 0,
            missingFields,
            parameters
          },
          duplicateRisk: dupRisk,
          details: {
            expiryDate: member.expiry_date.slice(0, 10),
            expiryDateFormatted: formattedDate,
            renewalFee: hasValidPrice ? planRecord.price : 'Data missing'
          }
        };
      });

      // 14. Evaluate Pending Dues Candidates
      const templatePendingDues = 'gym_pending_dues_reminder';
      const qualifyingPendingDues = candidateMembersWithDues;

      const warningsPendingDues: string[] = [];
      if (!isGymActive) warningsPendingDues.push('Gym account is inactive.');
      if (!isPendingDuesActive) warningsPendingDues.push('Pending Dues reminder preference is currently disabled in gym configuration.');

      const duplicateWarningsPendingDues: string[] = [];

      const evaluatedPendingDues = qualifyingPendingDues.map(member => {
        const blockReasons: string[] = [];
        const missingFields: string[] = [];

        if (!isGymActive) blockReasons.push('Gym account is inactive');
        if (!isPendingDuesActive) blockReasons.push('Pending Dues reminder preference is disabled in gym settings');

        // Phase A4.5B Check 1: Exclude suspended/cancelled/inactive members; Active/Expiring Soon eligible
        const excludedStatuses = ['Suspended', 'Cancelled', 'Inactive'];
        if (excludedStatuses.includes(member.status)) {
          blockReasons.push(`Member status is '${member.status}' (Suspended, Cancelled, and Inactive members are excluded)`);
        }

        const consent = evaluateConsent(member);
        if (consent.rawStatus === 'OPTED_OUT') {
          blockReasons.push('Member has opted out of WhatsApp notifications');
        } else if (consent.rawStatus !== 'CONSENTED') {
          blockReasons.push('WhatsApp consent is UNVERIFIED');
        } else if (!consent.normPhone) {
          blockReasons.push('Invalid or un-normalizable primary phone number');
        } else if (!consent.phoneMatch) {
          blockReasons.push('Primary phone changed after consent; consent invalidated');
        }

        const planName = member.plan || 'Standard';
        const financials = calculatePendingDuesFinancials(member, duesMemberCycles, completedPayments);

        if (!financials.isReconciled) {
          missingFields.push('Reconciled Cycle Fee Breakdown');
          blockReasons.push(...financials.missingData);
        }

        // Distinguish unpaid balance from overdue balance:
        let dueCategory: 'OVERDUE' | 'UNPAID_CURRENT' | 'NO_DUE_DATE' = 'NO_DUE_DATE';
        let dueDateFormatted = 'None recorded';
        if (member.due_date) {
          dueDateFormatted = formatDisplayDate(member.due_date);
          const rawDueDate = member.due_date.slice(0, 10);
          if (rawDueDate < today) {
            dueCategory = 'OVERDUE';
          } else {
            dueCategory = 'UNPAID_CURRENT';
          }
        }

        const parameters = [
          member.name,
          gymName,
          planName,
          financials.totalFeeStr,
          financials.amountPaidStr,
          financials.pendingDuesStr
        ];

        // Phase A4.5B Check 2: Cycle-aware duplicate audit
        const dupRisk = auditDuplicateRisk(member, templatePendingDues, 'pending-dues');
        if (dupRisk.requiresCycleReview) blockReasons.push('Historical message cycle requires review');
        if (dupRisk.isCurrentCycleDuplicate) {
          blockReasons.push(`Possible duplicate: Earlier ${templatePendingDues} already dispatched via Meta in current cycle`);
          duplicateWarningsPendingDues.push(`Member ${member.name} (${maskPhoneNumber(member.phone)}): ${dupRisk.warning}`);
        } else if (dupRisk.hasOlderCycleSend) {
          duplicateWarningsPendingDues.push(
            `Member ${member.name} (${maskPhoneNumber(member.phone)}): Prior send in older cycle on ${dupRisk.olderSendDates.join(', ')}. Current cycle not blocked; lack of cycle UUID reported as dispatch risk.`
          );
        }

        const eligibilityStatus = blockReasons.length === 0 ? 'ELIGIBLE' : 'BLOCKED';

        return {
          memberId: member.id,
          memberName: member.name,
          maskedPhone: maskPhoneNumber(member.phone),
          plan: planName,
          status: member.status,
          eligibilityStatus: eligibilityStatus as 'ELIGIBLE' | 'BLOCKED',
          blockReasons,
          consent: {
            status: consent.status,
            isAuthorized: consent.isAuthorized,
            rawStatus: consent.rawStatus,
            source: consent.source,
            phoneMatch: consent.phoneMatch
          },
          templateData: {
            isReady: financials.isReconciled,
            missingFields,
            parameters
          },
          duplicateRisk: dupRisk,
          details: {
            dueDate: member.due_date || null,
            dueDateFormatted,
            dueCategory,
            totalFee: financials.isReconciled ? financials.totalFee : 'Data missing / Needs review',
            amountPaid: financials.isReconciled ? financials.amountPaid : 'Data missing / Needs review',
            pendingDues: member.pending_dues,
            isReconciled: financials.isReconciled,
            reconciliationStatus: financials.reconciliationStatus
          }
        };
      });

      // 15. Aggregated Summaries (Phase A4.5B Check 3: Response consistency)
      const count7Qualifying = evaluated7Day.length;
      const count7Eligible = evaluated7Day.filter(c => c.eligibilityStatus === 'ELIGIBLE').length;
      const count7Blocked = evaluated7Day.filter(c => c.eligibilityStatus === 'BLOCKED').length;

      const count3Qualifying = evaluated3Day.length;
      const count3Eligible = evaluated3Day.filter(c => c.eligibilityStatus === 'ELIGIBLE').length;
      const count3Blocked = evaluated3Day.filter(c => c.eligibilityStatus === 'BLOCKED').length;

      const countExpQualifying = evaluatedExpired.length;
      const countExpEligible = evaluatedExpired.filter(c => c.eligibilityStatus === 'ELIGIBLE').length;
      const countExpBlocked = evaluatedExpired.filter(c => c.eligibilityStatus === 'BLOCKED').length;

      const countDuesQualifying = evaluatedPendingDues.length;
      const countDuesEligible = evaluatedPendingDues.filter(c => c.eligibilityStatus === 'ELIGIBLE').length;
      const countDuesBlocked = evaluatedPendingDues.filter(c => c.eligibilityStatus === 'BLOCKED').length;

      const totalQualifying = count7Qualifying + count3Qualifying + countExpQualifying + countDuesQualifying;
      const totalEligible = count7Eligible + count3Eligible + countExpEligible + countDuesEligible;
      const totalBlocked = count7Blocked + count3Blocked + countExpBlocked + countDuesBlocked;
      const totalDupWarnings = duplicateWarnings7Day.length + duplicateWarnings3Day.length + duplicateWarningsExpired.length + duplicateWarningsPendingDues.length;

      return res.json({
        success: true,
        dryRun: true,
        mode: 'READ_ONLY_EVALUATION',
        evaluationTimestamp: new Date().toISOString(),
        timezone,
        today,
        gym: {
          id: gym.id,
          name: gym.name,
          phone: gym.phone || null,
          status: gym.status,
          isActive: isGymActive
        },
        productionDispatchBlocked: true,
        productionBlockers: [
          'PER_GYM_META_CREDENTIALS_MISSING: Gym-specific Meta WhatsApp credentials and registered phone numbers are not configured for production delivery.',
          'EXPIRY_AND_DUES_SCHEDULING_MISSING: The current scheduled workflow does not run expiry or pending-dues jobs.',
          ...(!isWhatsAppLiveSendEnabled() ? ['GLOBAL_LIVE_SEND_SAFEGUARD: WHATSAPP_LIVE_SEND_ENABLED is not explicitly enabled.'] : []),
          ...(!isWhatsAppSharedProviderEnabled() ? ['SHARED_PROVIDER_CLOSED: WHATSAPP_SHARED_PROVIDER_ENABLED is not explicitly enabled.'] : [])
        ],
        overallSummary: {
          totalQualifyingCandidates: totalQualifying,
          totalEligible,
          totalBlocked,
          totalPossibleDuplicates: totalDupWarnings
        },
        reminders: {
          sevenDay: {
            type: '7-day',
            title: '7-Day Expiry Reminder',
            templateName: template7Day,
            language: 'en_IN',
            preferenceState: {
              is_active: is7DayActive,
              label: is7DayActive ? 'Saved: Enabled' : 'Preference Disabled'
            },
            targetCondition: `Membership expiry 4–7 calendar days ahead`,
            qualifyingCount: count7Qualifying,
            eligibleCount: count7Eligible,
            blockedCount: count7Blocked,
            missingConfigWarnings: warnings7Day,
            possibleDuplicateWarnings: duplicateWarnings7Day,
            candidates: evaluated7Day
          },
          threeDay: {
            type: '3-day',
            title: '3-Day Expiry Reminder',
            templateName: template3Day,
            language: 'en',
            preferenceState: {
              is_active: is3DayActive,
              label: is3DayActive ? 'Saved: Enabled' : 'Preference Disabled'
            },
            targetCondition: `Membership expiry 1–3 calendar days ahead`,
            qualifyingCount: count3Qualifying,
            eligibleCount: count3Eligible,
            blockedCount: count3Blocked,
            missingConfigWarnings: warnings3Day,
            possibleDuplicateWarnings: duplicateWarnings3Day,
            candidates: evaluated3Day
          },
          expired: {
            type: 'expired',
            title: 'Expired Membership Reminder',
            templateName: templateExpired,
            language: 'en',
            preferenceState: {
              is_active: isExpiredActive,
              label: isExpiredActive ? 'Saved: Enabled' : 'Preference Disabled'
            },
            targetCondition: `Membership expired 1–3 calendar days ago`,
            qualifyingCount: countExpQualifying,
            eligibleCount: countExpEligible,
            blockedCount: countExpBlocked,
            missingConfigWarnings: warningsExpired,
            possibleDuplicateWarnings: duplicateWarningsExpired,
            candidates: evaluatedExpired
          },
          pendingDues: {
            type: 'pending-dues',
            title: 'Pending Dues Reminder',
            templateName: templatePendingDues,
            language: 'en',
            preferenceState: {
              is_active: isPendingDuesActive,
              label: isPendingDuesActive ? 'Saved: Enabled' : 'Preference Disabled'
            },
            targetCondition: 'Eligible members with verified outstanding balance > â‚¹0',
            qualifyingCount: countDuesQualifying,
            eligibleCount: countDuesEligible,
            blockedCount: countDuesBlocked,
            missingConfigWarnings: warningsPendingDues,
            possibleDuplicateWarnings: duplicateWarningsPendingDues,
            candidates: evaluatedPendingDues
          }
        }
      });
    } catch (error: any) {
      console.error('Error running automation dry run:', error);
      res.status(500).json({ error: 'Failed to run automation dry run' });
    }
  });

  app.get('/api/reminders/overdue/preview', authenticateToken, async (req, res) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      const gymId = req.user.gymId;

      // 1. Fetch ReminderConfig for type = "overdue"
      const config = await prisma.reminderConfig.findUnique({
        where: {
          gymId_type: {
            gymId,
            type: 'overdue'
          }
        }
      });

      const configActive = config ? config.is_active : false;
      const templateText = config?.template_text || 'Hi {{name}}, your payment of {{amount}} is overdue. Please pay to continue access.';

      // 2. Fetch candidate members for this gym with pending dues > 0
      const today = getBusinessTodayString();

      const candidateMembers = await prisma.member.findMany({
        where: {
          gymId,
          archivedAt: null,
          pending_dues: { gt: 0 }
        },
        select: {
          id: true,
          name: true,
          phone: true,
          pending_dues: true,
          due_date: true
        },
        orderBy: {
          due_date: 'asc'
        }
      });

      // 3. Filter strictly for overdue:
      // pending_dues > 0, due_date != null, due_date not empty, due_date < today
      const overdueMembers = candidateMembers.filter(m => {
        if (!m.due_date || !m.due_date.trim()) return false;
        return m.due_date < today;
      });

      const overdueMemberCount = overdueMembers.length;
      const overdueAmount = overdueMembers.reduce((sum, m) => sum + (m.pending_dues || 0), 0);

      if (overdueMemberCount === 0) {
        return res.json({
          configActive,
          overdueMemberCount: 0,
          overdueAmount: 0,
          eligibleToRemindCount: 0,
          recentlyRemindedCount: 0,
          pendingReconciliationCount: 0, retryableFailureCount: 0, recordedNotSentCount: 0,
          retryLimitReachedCount: 0, failureNeedsReviewCount: 0,
          templateText,
          members: []
        });
      }

      // Delivery cooldown and in-flight protection use the same policy as recording.
      const now = new Date();
      const overdueMemberIds = overdueMembers.map(m => m.id);
      const recentMessages = await prisma.message.findMany({
        where: {
          gymId, type: 'Overdue Reminder', memberId: { in: overdueMemberIds },
          ...overdueHistoryWindow(now)
        },
        select: { memberId: true, status: true, providerStatus: true, providerMessageId: true, sent_at: true,
          deliveredAt: true, createdAt: true, retryCount: true }
      });
      const memberResults = overdueMembers.map(m => {
        const policy = overdueDisposition(recentMessages.filter(r => r.memberId === m.id), now);
        return {
          id: m.id, name: m.name, phone: m.phone,
          pendingDues: m.pending_dues, dueDate: m.due_date,
          canRemind: policy.canRemind, reason: policy.reason,
          canRecord: policy.canRecord, recordReason: policy.recordReason,
          recentlySent: policy.recentlySent, pendingReconciliation: policy.pendingReconciliation,
          retryableFailure: policy.retryableFailure, recordedNotSent: policy.recordedNotSent,
          retryLimitReached: policy.retryLimitReached, failureNeedsReview: policy.failureNeedsReview
        };
      });

      const eligibleToRemindCount = memberResults.filter(m => m.canRemind).length;
      const recentlyRemindedCount = memberResults.filter(m => m.recentlySent).length;
      const pendingReconciliationCount = memberResults.filter(m => m.pendingReconciliation).length;
      const retryableFailureCount = memberResults.filter(m => m.retryableFailure).length;
      const recordedNotSentCount = memberResults.filter(m => m.recordedNotSent).length;
      const retryLimitReachedCount = memberResults.filter(m => m.retryLimitReached).length;
      const failureNeedsReviewCount = memberResults.filter(m => m.failureNeedsReview).length;

      return res.json({
        configActive,
        overdueMemberCount,
        overdueAmount,
        eligibleToRemindCount,
        recentlyRemindedCount,
        pendingReconciliationCount, retryableFailureCount, recordedNotSentCount,
        retryLimitReachedCount, failureNeedsReviewCount,
        templateText,
        members: memberResults
      });
    } catch (error) {
      console.error('Error fetching overdue reminder preview:', error);
      return res.status(500).json({ error: 'Failed to fetch overdue reminder preview' });
    }
  });

  app.post('/api/reminders/overdue/record', authenticateToken, async (req, res) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      const gymId = req.user.gymId;

      // 1. Verify ReminderConfig for overdue
      const config = await prisma.reminderConfig.findUnique({
        where: {
          gymId_type: {
            gymId,
            type: 'overdue'
          }
        }
      });

      if (!config || !config.is_active) {
        return res.status(400).json({ error: 'Overdue reminders are disabled.' });
      }

      // 2. Query eligible members server-side (ignore any client-provided recipient IDs)
      const today = getBusinessTodayString();
      const candidateMembers = await prisma.member.findMany({
        where: {
          gymId,
          archivedAt: null,
          pending_dues: { gt: 0 }
        },
        select: {
          id: true,
          pending_dues: true,
          due_date: true
        },
        orderBy: {
          due_date: 'asc'
        }
      });

      const eligibleMembers = candidateMembers.filter(m => {
        if (!m.due_date || !m.due_date.trim()) return false;
        return m.due_date < today;
      });

      if (eligibleMembers.length === 0) {
        return res.json({
          success: true,
          recordedCount: 0,
          skippedCount: 0,
          failedCount: 0,
          totalRecordedAmount: 0,
          results: []
        });
      }

      let recordedCount = 0;
      let skippedCount = 0;
      let failedCount = 0;
      let totalRecordedAmount = 0;
      const results: Array<{ memberId: string; status: 'recorded' | 'skipped' | 'failed'; reason?: string }> = [];

      const now = new Date();
      // 3. Process each eligible member independently with serializable transaction
      for (const member of eligibleMembers) {
        try {
          const result = await prisma.$transaction(async (tx) => {
            return recordOverdueReminder(tx, gymId, member.id, now);
          }, {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable
          });

          if (result.status === 'recorded') {
            recordedCount++;
            totalRecordedAmount += (member.pending_dues || 0);
            results.push({ memberId: member.id, status: 'recorded' });
          } else {
            skippedCount++;
            results.push({ memberId: member.id, status: 'skipped', reason: result.reason });
          }
        } catch (err: any) {
          // Handle concurrency / serialization conflict by checking if the record was created
          try {
            const recentMessages = await prisma.message.findMany({
              where: { gymId, memberId: member.id, type: 'Overdue Reminder', ...overdueHistoryWindow(now) }
            });
            const policy = overdueDisposition(recentMessages, now);
            if (!policy.canRecord) {
              skippedCount++;
              results.push({ memberId: member.id, status: 'skipped', reason: policy.recordReason! });
              continue;
            }
          } catch {
            // Ignore secondary error
          }

          console.error('Failed to process an overdue reminder.');
          failedCount++;
          results.push({ memberId: member.id, status: 'failed', reason: 'Processing error' });
        }
      }

      if (recordedCount > 0) {
        try {
          await prisma.auditLog.create({
            data: {
              actorUserId: req.user.id,
              actorRole: req.user.role,
              action: 'OVERDUE_REMINDERS_RECORDED',
              targetType: 'Gym',
              targetId: gymId,
              gymId,
              metadata: {
                recordedCount,
                skippedCount,
                failedCount,
                totalRecordedAmount
              }
            }
          });
        } catch (auditErr) {
          console.error('Failed to create audit log for overdue reminders:', auditErr);
          return res.status(500).json({ error: 'Reminders recorded, but failed to log audit entry' });
        }
      }

      return res.json({
        success: true,
        recordedCount,
        skippedCount,
        failedCount,
        totalRecordedAmount,
        results
      });
    } catch (error) {
      console.error('Error recording overdue reminders:', error);
      return res.status(500).json({ error: 'Failed to record overdue reminders' });
    }
  });

  const STANDARD_MEMBERSHIP_PLANS: Record<string, number> = {
    'Monthly': 1,
    'Quarterly': 3,
    'Half-Yearly': 6,
    'Annual': 12
  };

  app.get('/api/membership-plans', authenticateToken, async (req, res) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const plans = await prisma.membershipPlan.findMany({
        where: { gymId: req.user.gymId },
        select: {
          id: true,
          name: true,
          durationMonths: true,
          price: true,
          isActive: true
        },
        orderBy: { durationMonths: 'asc' }
      });

      res.json(plans);
    } catch (error) {
      console.error('Error fetching membership plans:', error);
      res.status(500).json({ error: 'Failed to fetch membership plans' });
    }
  });

  app.put('/api/membership-plans', authenticateToken, async (req, res) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const { plans } = req.body;
      if (!plans || !Array.isArray(plans) || plans.length === 0) {
        return res.status(400).json({ error: 'Invalid request: "plans" must be a non-empty array' });
      }

      const seenNames = new Set<string>();

      for (const p of plans) {
        if (!p || typeof p !== 'object') {
          return res.status(400).json({ error: 'Invalid plan item' });
        }

        // Validate allowed plan name (exact canonical names only)
        if (!p.name || typeof p.name !== 'string' || !(p.name in STANDARD_MEMBERSHIP_PLANS)) {
          return res.status(400).json({
            error: `Invalid plan name: "${p.name}". Allowed: Monthly, Quarterly, Half-Yearly, Annual`
          });
        }

        // Check duplicates
        if (seenNames.has(p.name)) {
          return res.status(400).json({ error: `Duplicate plan name: "${p.name}"` });
        }
        seenNames.add(p.name);

        // Validate price: must be non-negative integer
        if (
          typeof p.price !== 'number' ||
          !Number.isInteger(p.price) ||
          isNaN(p.price) ||
          p.price < 0
        ) {
          return res.status(400).json({
            error: `Invalid price for plan "${p.name}". Price must be a non-negative integer`
          });
        }
      }

      const gymId = req.user.gymId;

      // Update in a single Prisma transaction
      const updatedPlans = await prisma.$transaction(async (tx) => {
        for (const p of plans) {
          await tx.membershipPlan.upsert({
            where: {
              gymId_name: {
                gymId: gymId,
                name: p.name
              }
            },
            update: {
              price: p.price,
              durationMonths: STANDARD_MEMBERSHIP_PLANS[p.name]
            },
            create: {
              gymId: gymId,
              name: p.name,
              durationMonths: STANDARD_MEMBERSHIP_PLANS[p.name],
              price: p.price,
              isActive: true
            }
          });
        }

        return await tx.membershipPlan.findMany({
          where: { gymId: gymId },
          select: {
            id: true,
            name: true,
            durationMonths: true,
            price: true,
            isActive: true
          },
          orderBy: { durationMonths: 'asc' }
        });
      });

      res.json({
        plans: updatedPlans
      });
    } catch (error) {
      console.error('Error updating membership plans:', error);
      res.status(500).json({ error: 'Failed to update membership plans' });
    }
  });

  // ==========================================
  // GYM CONTACT SETTINGS (Phase A4.4A)
  // ==========================================

  // Reading Gym Settings / Contact Number
  const getGymSettingsHandler = async (req: Request, res: Response) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      // Rule 2: Derive gymId strictly from session, never from client
      const gymId = req.user.gymId;
      const gym = await prisma.gym.findUnique({
        where: { id: gymId },
        select: {
          id: true,
          name: true,
          slug: true,
          phone: true,
          status: true
        }
      });

      if (!gym) {
        return res.status(404).json({ error: 'Gym not found' });
      }

      return res.json({
        gym: {
          id: gym.id,
          name: gym.name,
          slug: gym.slug,
          phone: gym.phone || null,
          status: gym.status
        }
      });
    } catch (error) {
      console.error('Error fetching gym settings:', error);
      return res.status(500).json({ error: 'Failed to fetch gym settings' });
    }
  };

  app.get('/api/gym/settings', authenticateToken, getGymSettingsHandler);
  app.get('/api/gym', authenticateToken, getGymSettingsHandler);

  // Updating Gym Settings / Contact Number
  const updateGymSettingsHandler = async (req: Request, res: Response) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Access denied. Gym account required.' });
      }

      // Rule 3: Only permit users with appropriate gym-management role to edit it
      const allowedRoles = ['admin', 'owner'];
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Permission denied. Gym management role required.' });
      }

      // Rule 2: Derive gymId from authenticated session, never client ID
      const gymId = req.user.gymId;
      const { phone } = req.body;

      if (phone === undefined) {
        return res.status(400).json({ error: 'phone field is required' });
      }

      let normalizedPhone: string | null = null;
      if (phone !== null && phone !== '') {
        if (typeof phone !== 'string') {
          return res.status(400).json({ error: 'Invalid phone format' });
        }
        const trimmedPhone = phone.trim();
        if (trimmedPhone !== '') {
          // Rule 4: Validate contact number supporting Indian mobile and landline formats
          const validated = normalizeIndianContactPhone(trimmedPhone);
          if (!validated) {
            return res.status(400).json({
              error: 'Invalid contact number. Please provide a valid Indian mobile or landline number.'
            });
          }
          normalizedPhone = validated;
        }
      }

      // Rule 5: Store in Gym.phone. Do not modify another gym's record.
      const updatedGym = await prisma.gym.update({
        where: { id: gymId },
        data: { phone: normalizedPhone },
        select: {
          id: true,
          name: true,
          slug: true,
          phone: true,
          status: true
        }
      });

      return res.json({
        success: true,
        gym: {
          id: updatedGym.id,
          name: updatedGym.name,
          slug: updatedGym.slug,
          phone: updatedGym.phone || null,
          status: updatedGym.status
        }
      });
    } catch (error) {
      console.error('Error updating gym contact:', error);
      return res.status(500).json({ error: 'Failed to update gym contact settings' });
    }
  };

  app.patch('/api/gym/settings', authenticateToken, updateGymSettingsHandler);
  app.put('/api/gym/settings', authenticateToken, updateGymSettingsHandler);
  app.patch('/api/gym', authenticateToken, updateGymSettingsHandler);
  app.put('/api/gym', authenticateToken, updateGymSettingsHandler);

  // ==========================================
  // PHASE A5.1: REPORTS MODULE (READ-ONLY, GYM-SCOPED)
  // ==========================================

  app.get('/api/reports/members', authenticateToken, async (req: Request, res: Response) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const gymId = req.user.gymId;
      const members = await prisma.member.findMany({
        where: { gymId },
        orderBy: { createdAt: 'desc' }
      });

      const normalized = members.map(m => ({
        ...m,
        name: m.name?.trim() || 'Unknown member',
        status: calculateEffectiveMemberStatus(m.expiry_date, m.status)
      }));

      const totalMembers = normalized.length;
      const activeMembers = normalized.filter(m => m.status === 'Active').length;
      const expiredMembers = normalized.filter(m => m.status === 'Expired').length;
      const expiringSoonMembers = normalized.filter(m => m.status === 'Expiring Soon').length;

      return res.json({
        metrics: {
          totalMembers,
          activeMembers,
          expiredMembers,
          expiringSoonMembers
        },
        members: normalized
      });
    } catch (error) {
      console.error('Error fetching member report:', error);
      return res.status(500).json({ error: 'Failed to generate member report' });
    }
  });

  app.get('/api/reports/payments', authenticateToken, async (req: Request, res: Response) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const gymId = req.user.gymId;
      const payments = await prisma.payment.findMany({
        where: { gymId },
        orderBy: [
          { createdAt: 'desc' },
          { id: 'desc' }
        ],
        include: {
          member: {
            select: {
              id: true,
              name: true,
              phone: true,
              photo_url: true
            }
          }
        }
      });

      const formatted = payments.map(p => ({
        ...p,
        member: p.member ? { ...p.member, name: p.member.name?.trim() || 'Unknown member' } : null,
        member_id: p.memberId
      }));

      const completed = formatted.filter(p => p.status === 'Completed');
      const totalCollected = completed.reduce((sum, p) => sum + p.amount, 0);
      const transactionCount = completed.length;
      const cashCollected = completed.filter(p => p.mode === 'Cash').reduce((sum, p) => sum + p.amount, 0);
      const upiCollected = completed.filter(p => p.mode === 'UPI').reduce((sum, p) => sum + p.amount, 0);
      const cardCollected = completed.filter(p => p.mode === 'Card').reduce((sum, p) => sum + p.amount, 0);

      return res.json({
        metrics: {
          totalCollected,
          transactionCount,
          cashCollected,
          upiCollected,
          cardCollected
        },
        payments: formatted
      });
    } catch (error) {
      console.error('Error fetching payments report:', error);
      return res.status(500).json({ error: 'Failed to generate payments report' });
    }
  });

  app.get('/api/reports/dues', authenticateToken, async (req: Request, res: Response) => {
    try {
      if (!req.user || !req.user.gymId) {
        return res.status(403).json({ error: 'Not associated with a gym' });
      }

      const gymId = req.user.gymId;
      const membersWithDues = await prisma.member.findMany({
        where: {
          gymId,
          pending_dues: { gt: 0 }
        },
        orderBy: { pending_dues: 'desc' }
      });

      const today = getBusinessTodayString();
      const duesList = membersWithDues.map(m => {
        const isOverdue = Boolean(m.due_date && m.due_date.trim() !== '' && m.due_date < today);
        const dueStatus = isOverdue ? 'OVERDUE' : 'PENDING';
        return {
          id: m.id,
          name: m.name,
          phone: m.phone,
          plan: m.plan,
          pending_dues: m.pending_dues,
          due_date: m.due_date,
          dueStatus,
          expiry_date: m.expiry_date
        };
      });

      const totalOutstandingDues = duesList.reduce((sum, m) => sum + m.pending_dues, 0);
      const memberCountWithDues = duesList.length;
      const overdueDues = duesList.filter(m => m.dueStatus === 'OVERDUE').reduce((sum, m) => sum + m.pending_dues, 0);
      const pendingDues = duesList.filter(m => m.dueStatus === 'PENDING').reduce((sum, m) => sum + m.pending_dues, 0);

      return res.json({
        metrics: {
          totalOutstandingDues,
          membersWithDues: memberCountWithDues,
          overdueDues,
          pendingDues
        },
        members: duesList
      });
    } catch (error) {
      console.error('Error fetching dues report:', error);
      return res.status(500).json({ error: 'Failed to generate dues report' });
    }
  });

  // Ensure unhandled API routes return JSON, not HTML
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const server = createHttpServer(app);
  let closeDevelopmentVite: (() => Promise<void>) | undefined;

  if (process.env.NODE_ENV === 'production') {
    // In production, esbuild compiles this to dist/server.cjs. 
    // The dist directory is where static files are.
    app.use(express.static(path.join(process.cwd(), 'dist')));
    app.get('/robots.txt', (req, res) => {
      res.type('text/plain').sendFile(path.join(process.cwd(), 'dist', 'robots.txt'), (err) => {
        if (err) {
          res.type('text/plain').sendFile(path.join(process.cwd(), 'public', 'robots.txt'));
        }
      });
    });
    app.get('*', (req, res) => {
      res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
    });
  } else {
    // In development, use Vite's middleware
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR === 'true' ? false : { server } },
      appType: 'spa'
    });
    closeDevelopmentVite = () => vite.close();
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
  });

  let isShuttingDown = false;

  const shutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    console.log(`Received ${signal}. Shutting down gracefully.`);

    const forceTimer = setTimeout(async () => {
      console.error('Forced shutdown timeout reached. Closing database and exiting non-zero.');
      try {
        await prisma.$disconnect();
      } catch {
        // Safe generic ignore
      }
      process.exit(1);
    }, 10000);

    if (closeDevelopmentVite) {
      void closeDevelopmentVite().catch(() => console.error('Error closing development Vite server.'));
    }
    server.close(async (err) => {
      if (err) {
        console.error('Error while closing server.');
      } else {
        console.log('Server closed.');
      }

      try {
        await prisma.$disconnect();
        console.log('Database connection closed.');
      } catch {
        console.error('Error disconnecting from database during shutdown.');
      } finally {
        clearTimeout(forceTimer);
        process.exit(0);
      }
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
