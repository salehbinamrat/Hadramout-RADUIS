import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localPaymentQr, renderIsolationTemplate } from '../src/lib/isolation-template-render';

test('payment QR is a locally generated PNG; empty or oversized link has no QR', async () => {
  const url = 'https://example.invalid/pay/synthetic-fixture?x=1&y=2';
  const image = await localPaymentQr(url);
  assert.match(image, /^data:image\/png;base64,/);
  assert.equal(Buffer.from(image.split(',')[1], 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(await localPaymentQr(''), '');
  assert.equal(await localPaymentQr('x'.repeat(10000)), '');
});
test('all HTML placeholders escape quotes and ampersands; text mode preserves URLs', () => {
  const vars = { paymentLink: 'https://example.invalid/?x=1&y="2"', qrCodeImage: 'x" onerror="alert(1)', name: '<script>&' };
  assert.equal(renderIsolationTemplate('{{paymentLink}}|{{qrCodeImage}}|{{name}}|{{unknown}}|{{toString}}', vars, true), 'https://example.invalid/?x=1&amp;y=&quot;2&quot;|x&quot; onerror=&quot;alert(1)|&lt;script&gt;&amp;||');
  assert.equal(renderIsolationTemplate('{{paymentLink}}', vars, false), vars.paymentLink);
});
