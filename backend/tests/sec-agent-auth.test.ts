import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { verifyAgentSession } from '../src/lib/agent-session-policy';
import { HttpError, publicRouteError } from '../src/lib/route-error-policy';

const secret = new TextEncoder().encode('synthetic-fixture-signing-key-only-123456789');
const other = new TextEncoder().encode('synthetic-other-signing-key-only-987654321');
const claims = { agentId: 'fixture-agent', phone: 'fixture-phone', sessionVersion: 3 };
const signed = (body: Record<string, unknown> = claims, key = secret, exp: number | string = '5m') =>
  new SignJWT(body).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(exp).sign(key);
const active = async () => ({ isActive: true, sessionVersion: 3 });

test('valid signed token requires matching live account; deleted, disabled, revoked and DB outage deny', async () => {
  const token = await signed();
  assert.deepEqual(await verifyAgentSession(token, secret, active), claims);
  for (const lookup of [async () => null, async () => ({isActive:false,sessionVersion:3}), async () => ({isActive:true,sessionVersion:4}), async () => {throw new Error('fixture database outage');}]) {
    assert.equal(await verifyAgentSession(token, secret, lookup), null);
  }
});
test('malformed, expired and incorrectly signed tokens do not reach account lookup', async () => {
  let reads = 0;
  const lookup = async () => {reads++; return active();};
  const noExpiry = await new SignJWT(claims).setProtectedHeader({alg:'HS256'}).sign(secret);
  for (const token of ['invalid', await signed(claims,other), await signed(claims,secret,1), noExpiry, await signed({agentId:claims.agentId,phone:claims.phone}), await signed({...claims,sessionVersion:-1}), await signed({...claims,sessionVersion:3.5}), await signed({...claims,sessionVersion:'3'})]) {
    assert.equal(await verifyAgentSession(token,secret,lookup),null);
  }
  assert.equal(reads,0);
});
test('public error responses preserve intended 4xx; redact unknown and typed server failures', () => {
  assert.deepEqual(publicRouteError(new HttpError(403,'غير مصرح')), {status:403,message:'غير مصرح'});
  for (const error of [new Error('fixture private database detail'), new HttpError(500,'fixture internal detail'), new HttpError(503,'fixture private outage'), 'fixture secret']) {
    const response=publicRouteError(error);
    assert.ok(response.status >= 500);
    assert.equal(response.message,'تعذر إكمال الطلب');
    assert.ok(!JSON.stringify(response).includes('fixture'));
  }
});
