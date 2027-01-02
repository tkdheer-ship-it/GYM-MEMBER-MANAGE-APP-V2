import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceKeysetCursor, processKeysetPage, readKeysetPage } from '../server/services/jobs/keysetPagination';

function cursorStore() {
  const values = new Map<string, string | null>();
  const prisma = { automationCursor: {
    findUnique: async ({ where }: any) => values.has(where.key) ? { value: values.get(where.key) } : null,
    create: async ({ data }: any) => {
      if (values.has(data.key)) throw Object.assign(new Error('Unique cursor'), { code: 'P2002' });
      values.set(data.key, data.value); return data;
    },
    updateMany: async ({ where, data }: any) => {
      const current = values.get(where.key);
      if (!values.has(where.key)) return { count: 0 };
      if (where.value !== undefined && current !== where.value) return { count: 0 };
      if (where.OR && !where.OR.some((condition: any) => condition.value === null ? current === null : current !== null && current < condition.value.lt)) return { count: 0 };
      values.set(where.key, data.value); return { count: 1 };
    },
    upsert: async ({ where, create, update }: any) => {
      const value = values.has(where.key) ? update.value : create.value;
      values.set(where.key, value);
      return { key: where.key, value };
    },
  } } as any;
  return { prisma, values };
}

test('keyset pages eventually cover records beyond the former batch size and resume after restart', async () => {
  const store = cursorStore();
  const records = Array.from({ length: 123 }, (_, i) => ({ id: `id-${String(i + 1).padStart(3, '0')}` }));
  const seen: string[] = [];
  for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
    const page = await readKeysetPage(store.prisma, 'cycles:g1', 50,
      async (after, take) => records.filter(row => !after || row.id > after).slice(0, take));
    assert.equal(page.items.length, pageIndex === 2 ? 23 : 50);
    await processKeysetPage(store.prisma, page, row => row.id, async row => { seen.push(row.id); });
    // A newly constructed worker uses only the durable cursor store to resume.
  }
  assert.equal(new Set(seen).size, 123);
  assert.equal(seen[0], 'id-001');
  assert.equal(seen.at(-1), 'id-123');
  const wrapped = await readKeysetPage(store.prisma, 'cycles:g1', 50,
    async (after, take) => records.filter(row => !after || row.id > after).slice(0, take));
  assert.equal(wrapped.items[0].id, 'id-001');
});

test('failed items advance the durable cursor and are revisited after wraparound', async () => {
  const store = cursorStore();
  const records = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const load = async (after: string | null, take: number) =>
    records.filter(row => !after || row.id > after).slice(0, take);
  const page = await readKeysetPage(store.prisma, 'debtors:g1', 2, load);
  const result = await processKeysetPage(store.prisma, page, row => row.id, async row => {
    if (row.id === 'a') throw new Error('mock failure');
  });
  assert.deepEqual(result, { processed: 2, failed: 1 });
  assert.equal(store.values.get('debtors:g1'), 'b');
  const next = await readKeysetPage(store.prisma, 'debtors:g1', 2, load);
  assert.deepEqual(next.items.map(row => row.id), ['c']);
  await processKeysetPage(store.prisma, next, row => row.id, async () => {});
  const wrapped = await readKeysetPage(store.prisma, 'debtors:g1', 2, load);
  assert.deepEqual(wrapped.items.map(row => row.id), ['a', 'b']);
  await advanceKeysetCursor(store.prisma, 'debtors:g1', 'a');
  assert.equal(store.values.get('debtors:g1'), 'a');
});

test('out-of-order workers cannot move a shared cursor backwards', async () => {
  const store = cursorStore();
  await advanceKeysetCursor(store.prisma, 'gyms', 'gym-m');
  await Promise.all([
    advanceKeysetCursor(store.prisma, 'gyms', 'gym-z'),
    advanceKeysetCursor(store.prisma, 'gyms', 'gym-p'),
  ]);
  assert.equal(store.values.get('gyms'), 'gym-z');
});

test('non-finite keyset page sizes are rejected before cursor access', async () => {
  const store = cursorStore();
  let loadCalled = false;
  const load = async (_after: string | null, _take: number) => {
    loadCalled = true;
    return [];
  };
  await assert.rejects(
    () => readKeysetPage(store.prisma, 'invalid:naN', Number.NaN, load),
    /Page size must be finite/,
  );
  await assert.rejects(
    () => readKeysetPage(store.prisma, 'invalid:infinity', Number.POSITIVE_INFINITY, load),
    /Page size must be finite/,
  );
  await assert.rejects(
    () => readKeysetPage(store.prisma, 'invalid:negative-infinity', Number.NEGATIVE_INFINITY, load),
    /Page size must be finite/,
  );
  assert.equal(loadCalled, false);
});
