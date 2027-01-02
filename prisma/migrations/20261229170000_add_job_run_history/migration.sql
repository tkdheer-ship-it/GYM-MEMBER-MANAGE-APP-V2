BEGIN;

CREATE TABLE "AutomationJobRun" (
  "id" TEXT NOT NULL,
  "jobKey" TEXT NOT NULL,
  "fence" BIGINT NOT NULL,
  "status" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  "summary" JSONB,
  "failureReason" TEXT,
  CONSTRAINT "AutomationJobRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AutomationJobRun_jobKey_fence_key" ON "AutomationJobRun"("jobKey", "fence");
CREATE INDEX "AutomationJobRun_jobKey_startedAt_idx" ON "AutomationJobRun"("jobKey", "startedAt");
CREATE INDEX "AutomationJobRun_status_startedAt_idx" ON "AutomationJobRun"("status", "startedAt");

COMMIT;
