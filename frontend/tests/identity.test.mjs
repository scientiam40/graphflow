import test from 'node:test';
import assert from 'node:assert/strict';
import {isAssignedToCurrentUser} from '../../.runtime/frontend-tests/src/modules/pp719/identity.js';

test('SSP contributor sees their assigned task despite a different display name', () => {
  assert.equal(isAssignedToCurrentUser({assignee_id: 42, assignee: 'ssp_internal'}, 42, 'Админ'), true);
});
test('matching names never grant another user an assignment', () => {
  assert.equal(isAssignedToCurrentUser({assignee_id: 43, assignee: 'Админ'}, 42, 'Админ'), false);
});
test('unassigned tasks do not belong to an absent session', () => {
  assert.equal(isAssignedToCurrentUser({assignee_id: null, assignee: ''}, undefined, ''), false);
  assert.equal(isAssignedToCurrentUser(undefined, 42, 'Админ'), false);
});
