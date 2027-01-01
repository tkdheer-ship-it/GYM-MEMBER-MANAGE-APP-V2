BEGIN;

-- Reject inconsistent associations before changing deletion behavior.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Payment" p
    LEFT JOIN "MembershipCycle" c ON c."id" = p."cycleId"
    WHERE p."cycleId" IS NOT NULL
      AND (c."id" IS NULL OR c."gymId" IS DISTINCT FROM p."gymId"
        OR c."memberId" IS DISTINCT FROM p."memberId")
  ) THEN
    RAISE EXCEPTION 'Cycle deletion policy migration blocked: payment cycle tenant mismatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "RenewalRequest" r
    LEFT JOIN "MembershipCycle" c ON c."id" = r."cycleId"
    WHERE r."cycleId" IS NOT NULL
      AND (c."id" IS NULL OR c."gymId" IS DISTINCT FROM r."gymId"
        OR c."memberId" IS DISTINCT FROM r."memberId")
  ) THEN
    RAISE EXCEPTION 'Cycle deletion policy migration blocked: renewal cycle tenant mismatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ReminderDispatch" d
    LEFT JOIN "MembershipCycle" c ON c."id" = d."cycleId"
    WHERE d."cycleId" IS NOT NULL
      AND (c."id" IS NULL OR c."gymId" IS DISTINCT FROM d."gymId"
        OR c."memberId" IS DISTINCT FROM d."memberId")
  ) THEN
    RAISE EXCEPTION 'Cycle deletion policy migration blocked: dispatch cycle tenant mismatch';
  END IF;
END $$;

-- Nullable cycleId is detached while required gym/member columns stay intact.
-- The deferred composite tenant FKs still reject cross-tenant references at commit.
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_cycleId_gymId_memberId_fkey";
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_cycleId_gymId_memberId_fkey"
  FOREIGN KEY ("cycleId", "gymId", "memberId")
  REFERENCES "MembershipCycle"("id", "gymId", "memberId")
  ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_cycleId_fkey"
  FOREIGN KEY ("cycleId") REFERENCES "MembershipCycle"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RenewalRequest" DROP CONSTRAINT "RenewalRequest_cycleId_gymId_memberId_fkey";
ALTER TABLE "RenewalRequest"
  ADD CONSTRAINT "RenewalRequest_cycleId_gymId_memberId_fkey"
  FOREIGN KEY ("cycleId", "gymId", "memberId")
  REFERENCES "MembershipCycle"("id", "gymId", "memberId")
  ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "RenewalRequest"
  ADD CONSTRAINT "RenewalRequest_cycleId_fkey"
  FOREIGN KEY ("cycleId") REFERENCES "MembershipCycle"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ReminderDispatch" DROP CONSTRAINT "ReminderDispatch_cycleId_gymId_memberId_fkey";
ALTER TABLE "ReminderDispatch" ALTER COLUMN "cycleId" DROP NOT NULL;
ALTER TABLE "ReminderDispatch"
  ADD CONSTRAINT "ReminderDispatch_cycleId_gymId_memberId_fkey"
  FOREIGN KEY ("cycleId", "gymId", "memberId")
  REFERENCES "MembershipCycle"("id", "gymId", "memberId")
  ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "ReminderDispatch"
  ADD CONSTRAINT "ReminderDispatch_cycleId_fkey"
  FOREIGN KEY ("cycleId") REFERENCES "MembershipCycle"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
