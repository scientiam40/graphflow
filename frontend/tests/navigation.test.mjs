import test from 'node:test';
import assert from 'node:assert/strict';
import {groupNavigation} from '../../.runtime/frontend-tests/src/ssp/navigation.js';
test('grouping preserves every available section exactly once', () => {
  const items = ['ksu','processes','strategy','swot','pest','dashboard','pp719','model','graph','company','settings','future-section'].map(key => [key,key,'icon']);
  const result = groupNavigation(items).flatMap(group => group.items);
  assert.equal(result.length, items.length);
  assert.deepEqual(result.map(item=>item[0]).sort(),items.map(item=>item[0]).sort());
});
test('grouping never introduces a section hidden by role permissions', () => {
  assert.equal(groupNavigation([['company','Компания','icon']]).length,1);
  assert.deepEqual(groupNavigation([]),[]);
});
