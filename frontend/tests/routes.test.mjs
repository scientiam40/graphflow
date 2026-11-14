import test from 'node:test';
import assert from 'node:assert/strict';
import {readCaseRoute, caseHash} from '../../.runtime/frontend-tests/src/modules/pp719/routes.js';
test('case link preserves project, tab and document across reload', () => {
  const route = {caseId:'case-719',project:'project-a',tab:'forms',document:'document-1'};
  assert.deepEqual(readCaseRoute(caseHash(route)), route);
});
test('invalid routes cannot introduce arbitrary paths or unknown tabs', () => {
  for (const value of ['#pp719','#pp719/cases/a/unknown','#pp719/cases/../forms','#pp719/cases/a/forms?project=../other'])
    assert.equal(readCaseRoute(value), null);
});
test('non-document tabs drop stale document focus', () => {
  assert.equal(readCaseRoute('#pp719/cases/case-a/products?document=old').document, undefined);
});
