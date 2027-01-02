import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMemberDisplayName } from '../src/utils/memberDisplay';

test('member display prefers normalized API name', () => {
  assert.equal(resolveMemberDisplayName('  Trithankar Kumar  ', 'Store Name'), 'Trithankar Kumar');
});

test('member display falls back to store name and then Unknown member', () => {
  assert.equal(resolveMemberDisplayName('   ', '  Store Name  '), 'Store Name');
  assert.equal(resolveMemberDisplayName('', null), 'Unknown member');
});
