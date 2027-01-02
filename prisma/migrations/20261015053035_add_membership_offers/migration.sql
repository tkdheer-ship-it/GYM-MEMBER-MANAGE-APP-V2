-- AlterTable
ALTER TABLE "MembershipCycle" ADD COLUMN     "discountAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "offerId" TEXT,
ADD COLUMN     "offerName" TEXT,
ADD COLUMN     "standardPrice" INTEGER;

-- CreateTable
CREATE TABLE "MembershipOffer" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "appliesTo" TEXT NOT NULL,
    "planTarget" TEXT NOT NULL,
    "discountType" TEXT NOT NULL,
    "discountValue" INTEGER NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipOffer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MembershipOffer_gymId_isActive_idx" ON "MembershipOffer"("gymId", "isActive");

-- CreateIndex
CREATE INDEX "MembershipOffer_gymId_startDate_endDate_idx" ON "MembershipOffer"("gymId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "MembershipCycle_gymId_offerId_idx" ON "MembershipCycle"("gymId", "offerId");

-- AddForeignKey
ALTER TABLE "MembershipCycle" ADD CONSTRAINT "MembershipCycle_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "MembershipOffer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipOffer" ADD CONSTRAINT "MembershipOffer_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE CASCADE ON UPDATE CASCADE;
