import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRadtestResponse } from '../src/lib/radtest-response';

test('received reject is not confused with expected accept in stderr', () => {
  const result = parseRadtestResponse('Sent Access-Request Id 1\n  User-Password = "dummy-password"\nReceived Access-Reject Id 1 from 127.0.0.1:1812\n', 'Expected Access-Accept got Access-Reject', true);
  assert.equal(result.responseType, 'Access-Reject');
  assert.equal(result.success, false);
  assert.equal(result.responseCode, '401');
  assert.doesNotMatch(result.rawOutput, /dummy-password|User-Password/);
});
test('actual accept includes only explicitly allowed numeric reply attributes', () => {
  const result = parseRadtestResponse('Sent Access-Request Id 5\n  User-Name = "dummy-card"\n  User-Password = "dummy-password"\nReceived Access-Accept Id 5 from 127.0.0.1:1812\n  Session-Timeout = 600\n  Mikrotik-Total-Limit-Gigawords = 5\n  Reply-Message = "dummy-secret"\n  Tunnel-Password = "dummy-password"\n', '');
  assert.equal(result.success, true);
  assert.deepEqual(result.attributes, [{name:'Session-Timeout',value:'600'},{name:'Mikrotik-Total-Limit-Gigawords',value:'5'}]);
  assert.doesNotMatch(result.rawOutput, /dummy-|User-Name|Password/);
});
test('missing, ambiguous, failed accept, timeout, and challenge never report success', () => {
  for (const r of [
    parseRadtestResponse('', 'Expected Access-Accept', true),
    parseRadtestResponse('Received Access-Accept Id 1\nReceived Access-Reject Id 1\n', ''),
    parseRadtestResponse('Received Access-Accept Id 1\n', '', true),
    parseRadtestResponse('', 'No reply from server', true),
    parseRadtestResponse('Received Access-Accept Id 1\n', '', true, true),
    parseRadtestResponse('Received Access-Challenge Id 1\n', ''),
  ]) assert.equal(r.success, false);
  assert.equal(parseRadtestResponse('', 'No reply from server', true).responseType,'Timeout');
  assert.equal(parseRadtestResponse('Received Access-Challenge Id 1\n','').responseType,'Access-Challenge');
});
