-- Refuse to apply until all existing related rows agree on gym/member/cycle identity.
-- No rows are repaired or deleted by this migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "MembershipCycle" c
    JOIN "Member" m ON m."id" = c."memberId"
    WHERE m."gymId" IS DISTINCT FROM c."gymId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a membership cycle and member have different gyms';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Payment" p
    JOIN "Member" m ON m."id" = p."memberId"
    WHERE m."gymId" IS DISTINCT FROM p."gymId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a payment and member have different gyms';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Payment" p
    LEFT JOIN "MembershipCycle" c ON c."id" = p."cycleId"
    WHERE p."cycleId" IS NOT NULL
      AND (c."id" IS NULL OR c."gymId" IS DISTINCT FROM p."gymId" OR c."memberId" IS DISTINCT FROM p."memberId")
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a payment references another gym/member cycle';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Message" x
    JOIN "Member" m ON m."id" = x."memberId"
    WHERE m."gymId" IS DISTINCT FROM x."gymId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a message and member have different gyms';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ReminderDispatch" d
    LEFT JOIN "Member" m ON m."id" = d."memberId"
    LEFT JOIN "MembershipCycle" c ON c."id" = d."cycleId"
    WHERE m."id" IS NULL OR c."id" IS NULL
      OR m."gymId" IS DISTINCT FROM d."gymId"
      OR c."gymId" IS DISTINCT FROM d."gymId"
      OR c."memberId" IS DISTINCT FROM d."memberId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a reminder dispatch has inconsistent tenant identity';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "RenewalRequest" r
    JOIN "Member" m ON m."id" = r."memberId"
    WHERE m."gymId" IS DISTINCT FROM r."gymId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a renewal request and member have different gyms';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "RenewalRequest" r
    LEFT JOIN "MembershipCycle" c ON c."id" = r."cycleId"
    WHERE r."cycleId" IS NOT NULL
      AND (c."id" IS NULL OR c."gymId" IS DISTINCT FROM r."gymId" OR c."memberId" IS DISTINCT FROM r."memberId")
  ) THEN
    RAISE EXCEPTION 'Tenant integrity migration blocked: a renewal request references another gym/member cycle';
  END IF;
END $$;

CREATE UNIQUE INDEX "Member_id_gymId_key" ON "Member"("id", "gymId");
CREATE UNIQUE INDEX "MembershipCycle_id_gymId_memberId_key" ON "MembershipCycle"("id", "gymId", "memberId");

ALTER TABLE "MembershipCycle" DROP CONSTRAINT "MembershipCycle_memberId_fkey";
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_memberId_fkey";
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_cycleId_fkey";
ALTER TABLE "Message" DROP CONSTRAINT "Message_memberId_fkey";
ALTER TABLE "ReminderDispatch" DROP CONSTRAINT "ReminderDispatch_memberId_fkey";
ALTER TABLE "ReminderDispatch" DROP CONSTRAINT "ReminderDispatch_cycleId_fkey";
ALTER TABLE "RenewalRequest" DROP CONSTRAINT "RenewalRequest_memberId_fkey";
ALTER TABLE "RenewalRequest" DROP CONSTRAINT "RenewalRequest_cycleId_fkey";

ALTER TABLE "MembershipCycle"
  ADD CONSTRAINT "MembershipCycle_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_cycleId_gymId_memberId_fkey"
  FOREIGN KEY ("cycleId", "gymId", "memberId") REFERENCES "MembershipCycle"("id", "gymId", "memberId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Message"
  ADD CONSTRAINT "Message_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReminderDispatch"
  ADD CONSTRAINT "ReminderDispatch_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReminderDispatch"
  ADD CONSTRAINT "ReminderDispatch_cycleId_gymId_memberId_fkey"
  FOREIGN KEY ("cycleId", "gymId", "memberId") REFERENCES "MembershipCycle"("id", "gymId", "memberId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RenewalRequest"
  ADD CONSTRAINT "RenewalRequest_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RenewalRequest"
  ADD CONSTRAINT "RenewalRequest_cycleId_gymId_memberId_fkey"
  FOREIGN KEY ("cycleId", "gymId", "memberId") REFERENCES "MembershipCycle"("id", "gymId", "memberId") ON DELETE RESTRICT ON UPDATE CASCADE;
