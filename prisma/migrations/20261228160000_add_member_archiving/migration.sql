-- Add optional archive timestamp to Member.
ALTER TABLE "Member" ADD COLUMN "archivedAt" TIMESTAMP(3);
