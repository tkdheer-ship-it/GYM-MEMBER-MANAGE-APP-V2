export function resolveMemberDisplayName(
  memberName?: string | null,
  storeName?: string | null,
): string {
  return memberName?.trim() || storeName?.trim() || 'Unknown member';
}
