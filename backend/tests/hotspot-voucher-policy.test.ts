import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateVoucherPolicy, encodeTotalLimit, type VoucherPolicyInput } from '../src/lib/hotspot-voucher-policy';

const GiB = 1073741824n;
const base: VoucherPolicyInput = {
  validityValue: 1, validityUnit: 'DAYS', usageQuota: null, usageDuration: null,
  usageDurationUnit: 'HOURS', firstLoginAt: null, expiresAt: null,
  now: new Date('2026-12-11T00:00:00Z'), consumedInputBytes: 0n,
  consumedOutputBytes: 0n, consumedSessionSeconds: 0n, sharedUsers: 1,
};
const evaluate = (overrides: Partial<VoucherPolicyInput> = {}) => evaluateVoucherPolicy({...base,...overrides});
const reconstructed = (r: Record<string,string>) => BigInt(r['Mikrotik-Total-Limit']) + 4294967296n * BigInt(r['Mikrotik-Total-Limit-Gigawords'] || '0');

test('field package 200: 1.46 GiB, 24-hour usage and validity', () => {
  const bytes = 146n * GiB / 100n;
  const r = evaluate({usageQuota:bytes,usageDuration:24});
  assert.equal(r.allowed,true); assert.equal(r.replies['Session-Timeout'],'86400');
  assert.equal(reconstructed(r.replies),bytes);
});
test('field package 1000: 12 GiB and 30 days usage but only 24-hour validity', () => {
  const r = evaluate({usageQuota:12n*GiB,usageDuration:30,usageDurationUnit:'DAYS'});
  assert.equal(r.remainingUsageSeconds,2592000n); assert.equal(r.remainingValidity,86400n);
  assert.equal(r.replies['Session-Timeout'],'86400'); assert.equal(reconstructed(r.replies),12n*GiB);
});
test('field package 2000: 25 GiB, 30-day validity and usage; no hidden 24-hour cap', () => {
  const r = evaluate({validityValue:30,usageQuota:25n*GiB,usageDuration:30,usageDurationUnit:'DAYS'});
  assert.equal(r.replies['Session-Timeout'],'2592000'); assert.equal(reconstructed(r.replies),25n*GiB);
});
test('reconnect retains absolute expiry and deducts both directions and total session time', () => {
  const r=evaluate({validityValue:30,usageQuota:25n*GiB,usageDuration:30,usageDurationUnit:'DAYS',
    firstLoginAt:new Date('2026-12-01T00:00:00Z'),expiresAt:new Date('2026-12-31T00:00:00Z'),
    consumedInputBytes:2n*GiB,consumedOutputBytes:3n*GiB,consumedSessionSeconds:11n*86400n});
  assert.equal(r.remainingBytes,20n*GiB); assert.equal(r.remainingValidity,20n*86400n);
  assert.equal(r.remainingUsageSeconds,19n*86400n); assert.equal(r.replies['Session-Timeout'],String(19*86400));
});
test('each exhausted dimension independently rejects, never emits unlimited zero', () => {
  const quota=evaluate({usageQuota:GiB,consumedInputBytes:GiB});
  const time=evaluate({usageDuration:1,consumedSessionSeconds:3600n});
  const expiry=evaluate({firstLoginAt:new Date('2026-12-10T00:00:00Z'),expiresAt:base.now});
  assert.deepEqual([quota.reason,time.reason,expiry.reason],['quota-exhausted','usage-exhausted','validity-expired']);
  for(const r of [quota,time,expiry]){assert.equal(r.allowed,false);assert.deepEqual(r.replies,{});}
});
test('explicit unlimited quota and usage do not remove validity or device constraints', () => {
  const r=evaluate({sharedUsers:3});
  assert.equal(r.remainingBytes,null); assert.equal(r.remainingUsageSeconds,null);
  assert.equal(r.replies['Session-Timeout'],'86400'); assert.equal(r.replies['Port-Limit'],'3');
  assert.ok(!('Mikrotik-Total-Limit' in r.replies));
});
test('32-bit boundary and high words preserve bytes exactly', () => {
  for(const n of [4294967295n,4294967296n,4294967297n,25n*GiB])assert.equal(reconstructed(encodeTotalLimit(n)),n);
  assert.throws(()=>encodeTotalLimit(0n)); assert.throws(()=>encodeTotalLimit(2n**64n));
});
test('unknown or malformed history/accounting does not silently turn into unlimited', () => {
  assert.throws(()=>evaluate({firstLoginAt:base.now}));
  assert.throws(()=>evaluate({consumedInputBytes:-1n}));
  assert.throws(()=>evaluate({usageDuration:0}));
  assert.throws(()=>evaluate({usageQuota:undefined as unknown as null}));
});
