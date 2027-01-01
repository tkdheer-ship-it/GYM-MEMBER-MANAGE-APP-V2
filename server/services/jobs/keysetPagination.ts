import type { PrismaClient } from '@prisma/client';

type CursorStore = Pick<PrismaClient, 'automationCursor'>;

export interface KeysetPage<T> {
  items: T[];
  hasMore: boolean;
  cursorKey: string;
}

/** Read the next bounded page, wrapping to the beginning after reaching the end. */
export async function readKeysetPage<T>(
  prisma: CursorStore,
  cursorKey: string,
  take: number,
  load: (after: string | null, take: number) => Promise<T[]>,
): Promise<KeysetPage<T>> {
  if (!Number.isFinite(take)) throw new RangeError('Page size must be finite');
  const limit = Math.max(1, Math.floor(take));
  const current = await prisma.automationCursor.findUnique({
    where: { key: cursorKey }, select: { value: true },
  });
  let after = current?.value || null;
  let rows = await load(after, limit + 1);
  // Reset only if the cursor still has the value we observed. Another worker
  // may have advanced it while this worker was checking the end of the set.
  for (let retries = 0; rows.length === 0 && after !== null && retries < 4; retries++) {
    const reset = await prisma.automationCursor.updateMany({
      where: { key: cursorKey, value: after }, data: { value: null },
    });
    if (reset.count === 1) after = null;
    else {
      const latest = await prisma.automationCursor.findUnique({ where: { key: cursorKey }, select: { value: true } });
      after = latest?.value || null;
    }
    rows = await load(after, limit + 1);
  }
  const items = rows.slice(0, limit);
  return { items, hasMore: rows.length > limit, cursorKey };
}

/** Advance only after the item was attempted. A crash before this write replays that item safely. */
export async function advanceKeysetCursor(
  prisma: CursorStore,
  cursorKey: string,
  value: string,
): Promise<void> {
  try {
    await prisma.automationCursor.create({ data: { key: cursorKey, value } });
    return;
  } catch (error: any) {
    if (error?.code !== 'P2002') throw error;
  }
  // Keyset order and this comparison use the same database string ordering.
  // An older worker can never move a shared cursor backwards.
  await prisma.automationCursor.updateMany({
    where: { key: cursorKey, OR: [{ value: null }, { value: { lt: value } }] },
    data: { value },
  });
}

/** Run each item independently and persist progress after success or failure. */
export async function processKeysetPage<T>(
  prisma: CursorStore,
  page: KeysetPage<T>,
  cursorOf: (item: T) => string,
  run: (item: T) => Promise<void>,
): Promise<{ processed: number; failed: number }> {
  let failed = 0;
  for (const item of page.items) {
    try {
      await run(item);
    } catch {
      failed++;
    }
    await advanceKeysetCursor(prisma, page.cursorKey, cursorOf(item));
  }
  return { processed: page.items.length, failed };
}
