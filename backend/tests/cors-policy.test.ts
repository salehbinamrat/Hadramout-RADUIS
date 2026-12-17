import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApiCorsHeaders, resolveAllowedOrigin } from '../src/lib/cors-policy';

test('CORS uses first valid explicit HTTP(S) origin, never wildcard credentials', () => {
  const env = { ALLOWED_ORIGINS: '*, https://admin.example.test, https://other.example.test', NEXTAUTH_URL: 'https://fallback.example.test' };
  const headers = Object.fromEntries(buildApiCorsHeaders(env).map(({key,value}) => [key,value]));
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://admin.example.test');
  assert.equal(headers['Access-Control-Allow-Credentials'], 'true');
  assert.equal(headers.Vary, 'Origin');
  assert.match(headers['Cache-Control'], /no-store/);
});

test('CORS rejects invalid explicit origins and falls back to configured auth origin', () => {
  assert.equal(resolveAllowedOrigin({ALLOWED_ORIGINS: '*, null, file:///tmp, https://user:pw@example.test, https://bad.example.test/path', NEXTAUTH_URL: 'https://admin.example.test/login'}), 'https://admin.example.test');
  assert.equal(resolveAllowedOrigin({ALLOWED_ORIGINS: '*', NEXTAUTH_URL: 'invalid'}), 'http://localhost:3000');
  assert.equal(resolveAllowedOrigin({CORS_ALLOWED_ORIGIN: 'https://admin.example.test:8443'}), 'https://admin.example.test:8443');
});
