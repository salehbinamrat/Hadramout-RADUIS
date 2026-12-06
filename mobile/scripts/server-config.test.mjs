import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolveBuildConfig, UNCONFIGURED_SERVER } from './server-config.mjs';

test('ordinary CI builds do not target a live server or publish', () => {
  assert.deepEqual(resolveBuildConfig(), { serverUrl: UNCONFIGURED_SERVER, publish: false });
  assert.equal(resolveBuildConfig({ serverUrl: 'http://10.0.2.2:3001/' }).serverUrl, 'http://10.0.2.2:3001');
});
test('foreign upstream, ambiguous and injection-like URLs are refused', () => {
  for (const serverUrl of ['https://radius.salfa.my.id', 'https://RADIUS.SALFA.MY.ID.', 'https://salfa.my.id', 'https://user:pass@isp.test', 'https://isp.test/path', 'https://isp.test/?x=1', 'https://isp.test/#foo', 'file:///tmp', 'https://isp.test/;echo bad']) {
    assert.throws(() => resolveBuildConfig({ serverUrl }));
  }
});
test('publication requires explicit main dispatch and a real HTTPS server', () => {
  const release = { publish: true, event: 'workflow_dispatch', ref: 'refs/heads/main', serverUrl: 'https://radius.example.org' };
  assert.equal(resolveBuildConfig(release).publish, true);
  for (const changes of [{ event: 'push' }, { ref: 'refs/heads/feature' }, { serverUrl: '' }, { serverUrl: UNCONFIGURED_SERVER }, { serverUrl: 'http://192.168.1.1' }, { serverUrl: 'https://localhost' }]) {
    assert.throws(() => resolveBuildConfig({ ...release, ...changes }));
  }
});
test('all five clients use a reserved non-production fallback and keep configurable server', () => {
  for (const role of ['admin', 'customer', 'agent', 'collector', 'technician']) {
    const src = readFileSync(new URL('../' + role + '_app/lib/core/api/api_client.dart', import.meta.url), 'utf8');
    assert.ok(src.includes("defaultValue: 'https://hadramout.invalid'"));
    assert.ok(!src.includes("defaultValue: 'https://radius.salfa.my.id'"));
    assert.match(src, /Future<void> setBaseUrl\(/);
    assert.match(src, /readServerUrl\(/);
  }
});
test('APK workflow gates publication after every matrix build and uses validated URL', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.match(workflow, /branches: \[main\]/);
  assert.match(workflow, /needs: \[config, build\]/);
  assert.match(workflow, /--dart-define="API_BASE_URL=\$API_BASE_URL"/);
  assert.match(workflow, /apksigner/);
  assert.match(workflow, /sha256sum -c/);
  assert.doesNotMatch(workflow, /radius\.salfa\.my\.id|github\.event_name == 'push' \|\| inputs\.release/);
});
