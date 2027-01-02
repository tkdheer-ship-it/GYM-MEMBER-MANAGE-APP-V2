BEGIN;

CREATE TABLE "AutomationJobLease" (
  "key" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "fence" BIGINT NOT NULL DEFAULT 0,
  "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
  "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AutomationJobLease_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "AutomationJobLease_leaseExpiresAt_idx"
  ON "AutomationJobLease"("leaseExpiresAt");

COMMIT;
