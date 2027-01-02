BEGIN;

-- Fail before changing constraints if any existing dispatch points across a tenant.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "ReminderDispatch" d
    JOIN "Message" m ON m."id" = d."messageId"
    WHERE d."messageId" IS NOT NULL
      AND (d."gymId" IS DISTINCT FROM m."gymId"
        OR d."memberId" IS DISTINCT FROM m."memberId")
  ) THEN
    RAISE EXCEPTION 'Reliability migration blocked: a reminder dispatch links to another gym/member message';
  END IF;
END $$;

CREATE UNIQUE INDEX "Message_id_gymId_memberId_key"
  ON "Message"("id", "gymId", "memberId");

ALTER TABLE "ReminderDispatch" DROP CONSTRAINT "ReminderDispatch_messageId_fkey";
ALTER TABLE "ReminderDispatch"
  ADD CONSTRAINT "ReminderDispatch_messageId_gymId_memberId_fkey"
  FOREIGN KEY ("messageId", "gymId", "memberId")
  REFERENCES "Message"("id", "gymId", "memberId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "AutomationCursor" (
  "key" TEXT NOT NULL,
  "value" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AutomationCursor_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "PaymentReceiptOutbox" (
  "paymentId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  "nextAttemptAt" TIMESTAMP(3),
  "claimedAt" TIMESTAMP(3),
  "leaseExpiresAt" TIMESTAMP(3),
  "providerMessageId" TEXT,
  "providerStatus" TEXT,
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentReceiptOutbox_pkey" PRIMARY KEY ("paymentId")
);

ALTER TABLE "PaymentReceiptOutbox"
  ADD CONSTRAINT "PaymentReceiptOutbox_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "Payment"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "PaymentReceiptOutbox_status_nextAttemptAt_idx"
  ON "PaymentReceiptOutbox"("status", "nextAttemptAt");
CREATE INDEX "PaymentReceiptOutbox_leaseExpiresAt_idx"
  ON "PaymentReceiptOutbox"("leaseExpiresAt");
CREATE UNIQUE INDEX "PaymentReceiptOutbox_providerMessageId_key"
  ON "PaymentReceiptOutbox"("providerMessageId");
CREATE INDEX "Payment_gymId_id_idx" ON "Payment"("gymId", "id");

COMMIT;
