-- CreateTable
CREATE TABLE "MembershipPlan" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "durationMonths" INTEGER NOT NULL,
    "price" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MembershipPlan_gymId_idx" ON "MembershipPlan"("gymId");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipPlan_gymId_name_key" ON "MembershipPlan"("gymId", "name");

-- AddForeignKey
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill standard baseline plans for all existing Gyms
INSERT INTO "MembershipPlan" ("id", "gymId", "name", "durationMonths", "price", "isActive", "createdAt", "updatedAt")
SELECT
    'plan_' || substr(md5(g."id" || '_' || p.name), 1, 24) AS "id",
    g."id" AS "gymId",
    p.name,
    p.durationMonths,
    0 AS "price",
    true AS "isActive",
    CURRENT_TIMESTAMP AS "createdAt",
    CURRENT_TIMESTAMP AS "updatedAt"
FROM "Gym" g
CROSS JOIN (
    VALUES
        ('Monthly', 1),
        ('Quarterly', 3),
        ('Half-Yearly', 6),
        ('Annual', 12)
) AS p(name, durationMonths)
ON CONFLICT ("gymId", "name") DO NOTHING;
