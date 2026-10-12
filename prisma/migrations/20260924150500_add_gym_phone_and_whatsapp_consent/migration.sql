-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "whatsappConsentAt" TIMESTAMP(3),
ADD COLUMN     "whatsappConsentPhone" TEXT,
ADD COLUMN     "whatsappConsentSource" TEXT,
ADD COLUMN     "whatsappConsentStatus" TEXT NOT NULL DEFAULT 'UNVERIFIED',
ADD COLUMN     "whatsappConsentWithdrawnAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Gym" ADD COLUMN     "phone" TEXT;

-- CreateIndex
CREATE INDEX "Member_gymId_whatsappConsentStatus_idx" ON "Member"("gymId", "whatsappConsentStatus");
