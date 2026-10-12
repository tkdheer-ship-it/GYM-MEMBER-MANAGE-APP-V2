-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "cycleId" TEXT;

-- CreateTable
CREATE TABLE "MembershipCycle" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "cycleNumber" INTEGER NOT NULL,
    "planName" TEXT NOT NULL,
    "planDurationMonths" INTEGER NOT NULL,
    "planPrice" INTEGER NOT NULL,
    "startDate" TEXT NOT NULL,
    "expiryDate" TEXT NOT NULL,
    "dueDate" TEXT,
    "amountPaid" INTEGER NOT NULL DEFAULT 0,
    "balanceDue" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "reconciliationStatus" TEXT NOT NULL DEFAULT 'VERIFIED',
    "isLegacy" BOOLEAN NOT NULL DEFAULT false,
    "legacyNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderDispatch" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "reminderType" TEXT NOT NULL,
    "templateName" TEXT,
    "templateLanguage" TEXT NOT NULL DEFAULT 'en',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "logicalIntentKey" TEXT NOT NULL,
    "duesSequence" INTEGER,
    "cooldownUntil" TIMESTAMP(3),
    "provider" TEXT DEFAULT 'meta',
    "providerMessageId" TEXT,
    "providerStatus" TEXT,
    "messageId" TEXT,
    "claimedBy" TEXT,
    "claimedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "lastAttemptAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "reconciliationStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "reconciledAt" TIMESTAMP(3),
    "reconciliationNotes" TEXT,
    "failureCode" TEXT,
    "failureReason" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReminderDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MembershipCycle_gymId_status_idx" ON "MembershipCycle"("gymId", "status");

-- CreateIndex
CREATE INDEX "MembershipCycle_memberId_status_idx" ON "MembershipCycle"("memberId", "status");

-- CreateIndex
CREATE INDEX "MembershipCycle_gymId_expiryDate_idx" ON "MembershipCycle"("gymId", "expiryDate");

-- CreateIndex
CREATE INDEX "MembershipCycle_gymId_startDate_idx" ON "MembershipCycle"("gymId", "startDate");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipCycle_memberId_cycleNumber_key" ON "MembershipCycle"("memberId", "cycleNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ReminderDispatch_logicalIntentKey_key" ON "ReminderDispatch"("logicalIntentKey");

-- CreateIndex
CREATE INDEX "ReminderDispatch_gymId_status_idx" ON "ReminderDispatch"("gymId", "status");

-- CreateIndex
CREATE INDEX "ReminderDispatch_cycleId_reminderType_idx" ON "ReminderDispatch"("cycleId", "reminderType");

-- CreateIndex
CREATE INDEX "ReminderDispatch_memberId_reminderType_idx" ON "ReminderDispatch"("memberId", "reminderType");

-- CreateIndex
CREATE INDEX "ReminderDispatch_status_nextAttemptAt_idx" ON "ReminderDispatch"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ReminderDispatch_leaseExpiresAt_idx" ON "ReminderDispatch"("leaseExpiresAt");

-- CreateIndex
CREATE INDEX "ReminderDispatch_providerMessageId_idx" ON "ReminderDispatch"("providerMessageId");

-- CreateIndex
CREATE INDEX "Payment_cycleId_idx" ON "Payment"("cycleId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MembershipCycle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipCycle" ADD CONSTRAINT "MembershipCycle_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipCycle" ADD CONSTRAINT "MembershipCycle_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderDispatch" ADD CONSTRAINT "ReminderDispatch_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderDispatch" ADD CONSTRAINT "ReminderDispatch_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderDispatch" ADD CONSTRAINT "ReminderDispatch_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MembershipCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderDispatch" ADD CONSTRAINT "ReminderDispatch_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
