import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateVoucherPolicy, encodeTotalLimit, type VoucherPolicyInput } from '../src/lib/hotspot-voucher-policy';

const GiB = BigInt(1073741824);
const base: VoucherPolicyInput = {
  validityValue: 1, validityUnit: 'DAYS', usageQuota: null, usageDuration: null,
  usageDurationUnit: 'HOURS', firstLoginAt: null, expiresAt: null,
  now: new Date('2026-12-11T00:00:00Z'), consumedInputBytes: BigInt(0),
  consumedOutputBytes: BigInt(0), consumedSessionSeconds: BigInt(0), sharedUsers: 1,
};
const evaluate = (overrides: Partial<VoucherPolicyInput> = {}) => evaluateVoucherPolicy({...base,...overrides});
const reconstructed = (r: Record<string,string>) => BigInt(r['Mikrotik-Total-Limit']) + BigInt(4294967296) * BigInt(r['Mikrotik-Total-Limit-Gigawords'] || '0');

test('field package 200: 1.46 GiB, 24-hour usage and validity', () => {
  const bytes = BigInt(146) * GiB / BigInt(100);
  const r = evaluate({usageQuota:bytes,usageDuration:24});
  assert.equal(r.allowed,true); assert.equal(r.replies['Session-Timeout'],'86400');
  assert.equal(reconstructed(r.replies),bytes);
});
test('field package 1000: 12 GiB and 30 days usage but only 24-hour validity', () => {
  const r = evaluate({usageQuota:BigInt(12)*GiB,usageDuration:30,usageDurationUnit:'DAYS'});
  assert.equal(r.remainingUsageSeconds,BigInt(2592000)); assert.equal(r.remainingValidity,BigInt(86400));
  assert.equal(r.replies['Session-Timeout'],'86400'); assert.equal(reconstructed(r.replies),BigInt(12)*GiB);
});
test('field package 2000: 25 GiB, 30-day validity and usage; no hidden 24-hour cap', () => {
  const r = evaluate({validityValue:30,usageQuota:BigInt(25)*GiB,usageDuration:30,usageDurationUnit:'DAYS'});
  assert.equal(r.replies['Session-Timeout'],'2592000'); assert.equal(reconstructed(r.replies),BigInt(25)*GiB);
});
test('reconnect retains absolute expiry and deducts both directions and total session time', () => {
  const r=evaluate({validityValue:30,usageQuota:BigInt(25)*GiB,usageDuration:30,usageDurationUnit:'DAYS',
    firstLoginAt:new Date('2026-12-01T00:00:00Z'),expiresAt:new Date('2026-12-31T00:00:00Z'),
    consumedInputBytes:BigInt(2)*GiB,consumedOutputBytes:BigInt(3)*GiB,consumedSessionSeconds:BigInt(11)*BigInt(86400)});
  assert.equal(r.remainingBytes,BigInt(20)*GiB); assert.equal(r.remainingValidity,BigInt(20)*BigInt(86400));
  assert.equal(r.remainingUsageSeconds,BigInt(19)*BigInt(86400)); assert.equal(r.replies['Session-Timeout'],String(19*86400));
});
test('each exhausted dimension independently rejects, never emits unlimited zero', () => {
  const quota=evaluate({usageQuota:GiB,consumedInputBytes:GiB});
  const time=evaluate({usageDuration:1,consumedSessionSeconds:BigInt(3600)});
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
  for(const n of [BigInt(4294967295),BigInt(4294967296),BigInt(4294967297),BigInt(25)*GiB])assert.equal(reconstructed(encodeTotalLimit(n)),n);
  assert.throws(()=>encodeTotalLimit(BigInt(0))); assert.throws(()=>encodeTotalLimit(BigInt(2)**BigInt(64)));
});
test('unknown or malformed history/accounting does not silently turn into unlimited', () => {
  assert.throws(()=>evaluate({firstLoginAt:base.now}));
  assert.throws(()=>evaluate({consumedInputBytes:-BigInt(1)}));
  assert.throws(()=>evaluate({usageDuration:0}));
  assert.throws(()=>evaluate({usageQuota:undefined as unknown as null}));
});

test('large field quotas: 150, 151, 200, 500 GiB and 1 TiB preserve exact remaining bytes', () => {
  for(const size of [150,151,200,500,1024]){
    const quota=BigInt(size)*GiB;
    const full=evaluate({usageQuota:quota});
    assert.equal(reconstructed(full.replies),quota);
    const used=quota-BigInt(3)*GiB-BigInt(17);
    const reduced=evaluate({usageQuota:quota,consumedInputBytes:used/BigInt(2),consumedOutputBytes:used-used/BigInt(2)});
    assert.equal(reduced.remainingBytes,BigInt(3)*GiB+BigInt(17));
    assert.equal(reconstructed(reduced.replies),BigInt(3)*GiB+BigInt(17));
    const last=evaluate({usageQuota:quota,consumedInputBytes:quota-BigInt(1)});
    assert.equal(reconstructed(last.replies),BigInt(1));
    assert.equal(evaluate({usageQuota:quota,consumedOutputBytes:quota}).reason,'quota-exhausted');
  }
});
