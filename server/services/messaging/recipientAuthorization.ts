import type { PrismaClient } from '@prisma/client';
import { normalizeIndianMobile } from '../../utils/phone';

export type RecipientAuthorization =
  | { authorized: true; gymId: string; memberId: string; normalizedPhone: string }
  | { authorized: false; reason: string };

/** Shared recipient authorization used immediately before every transport call. */
export async function authorizeWhatsAppRecipient(
  prisma: PrismaClient,
  gymIdInput: string,
  memberIdInput: string,
): Promise<RecipientAuthorization> {
  const gymId = gymIdInput?.trim();
  const memberId = memberIdInput?.trim();
  if (!gymId || !memberId) return { authorized: false, reason: 'Gym and member context are required' };

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId },
    select: {
      id: true, gymId: true, phone: true, archivedAt: true,
      whatsappConsentStatus: true, whatsappConsentPhone: true, whatsappConsentWithdrawnAt: true,
    },
  });
  if (!member || member.gymId !== gymId || member.archivedAt) {
    return { authorized: false, reason: 'Active member not found in this gym' };
  }
  if (member.whatsappConsentStatus !== 'CONSENTED' || member.whatsappConsentWithdrawnAt) {
    return { authorized: false, reason: 'Current WhatsApp consent is required' };
  }
  const normalizedPhone = normalizeIndianMobile(member.phone);
  const consentPhone = normalizeIndianMobile(member.whatsappConsentPhone);
  if (!normalizedPhone || !consentPhone || normalizedPhone !== consentPhone) {
    return { authorized: false, reason: 'WhatsApp consent does not match the current phone number' };
  }
  return { authorized: true, gymId, memberId: member.id, normalizedPhone };
}
