import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { HADRAMOUT_REPO, isHadramoutOrigin, apkGithubBase, gitUpdateStatus, selectApkAsset } from '../src/server/update-source.ts';

test('origin allowlist matches independent HTTPS and SSH forms only', () => {
  for (const url of ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/']) {
    assert.equal(isHadramoutOrigin(url + HADRAMOUT_REPO), true);
    assert.equal(isHadramoutOrigin(url + HADRAMOUT_REPO + '.git'), true);
  }
  for (const url of ['', 'https://github.com/s4lfanet/salfanet-radius', 'https://github.com/' + HADRAMOUT_REPO + '-other', 'https://github.com/' + HADRAMOUT_REPO + '\nhttps://other.test/repo']) assert.equal(isHadramoutOrigin(url), false);
});
test('APK repository defaults to Hadramout; foreign overrides are rejected', () => {
  const expected = 'https://github.com/' + HADRAMOUT_REPO + '/releases/download/apk-latest';
  for (const value of [undefined, '', HADRAMOUT_REPO]) assert.equal(apkGithubBase(value), expected);
  for (const value of ['s4lfanet/salfanet-radius', '../other', HADRAMOUT_REPO + '?x=1']) assert.equal(apkGithubBase(value), null);
});
const local = 'a'.repeat(40);
const remote = 'b'.repeat(40);
function fakeGit({ origin = 'https://github.com/' + HADRAMOUT_REPO + '.git', head = remote, count = '2', diverged = false, offline = false } = {}) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    switch (args[0]) {
      case 'remote': return origin;
      case 'fetch': if (offline) throw Error('offline'); return '';
      case 'rev-parse': return head;
      case 'rev-list': return count;
      case 'merge-base': if (diverged) throw Error('diverged'); return '';
      default: throw Error('unexpected git operation');
    }
  };
  return { calls, run };
}
test('foreign origin causes no network request', () => {
  const g = fakeGit({ origin: 'https://github.com/s4lfanet/salfanet-radius.git' });
  assert.equal(gitUpdateStatus(g.run, local).remoteCommit, 'unknown');
  assert.equal(g.calls.length, 1);
});
test('only a fast-forward main update is advertised', () => {
  const g = fakeGit();
  assert.deepEqual(gitUpdateStatus(g.run, local), { remoteCommit: remote, hasUpdate: true, behindCount: 2 });
  assert.deepEqual(g.calls[1], ['fetch', '--quiet', 'origin', 'refs/heads/main:refs/remotes/origin/main']);
  for (const options of [{ head: local }, { count: '0' }, { diverged: true }, { offline: true }, { count: 'NaN' }]) {
    assert.equal(gitUpdateStatus(fakeGit(options).run, local).hasUpdate, false);
  }
});
test('APK must match exact role and ABI and have a valid version and size', () => {
  const entry = { name: 'salfanet-admin-arm64-v8a.apk', versionCode: 42, size: 100 };
  const manifest = { files: { 'arm64-v8a': entry } };
  assert.deepEqual(selectApkAsset(manifest, 'admin'), entry);
  assert.equal(selectApkAsset(manifest, 'customer'), null);
  assert.equal(selectApkAsset(manifest, 'admin', 'x86_64'), null);
  assert.equal(selectApkAsset(manifest, 'admin', '__proto__'), null);
  for (const bad of [{ ...entry, name: 'salfanet-agent-arm64-v8a.apk' }, { ...entry, name: '../salfanet-admin-arm64-v8a.apk' }, { ...entry, versionCode: 0 }, { ...entry, versionCode: '42' }, { ...entry, size: -1 }]) {
    assert.equal(selectApkAsset({ files: { 'arm64-v8a': bad } }, 'admin'), null);
  }
});
test('production call sites use shared policies', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const info = read('../src/app/api/admin/system/info/route.ts');
  const apk = read('../src/server/services/apk-release.service.ts');
  assert.match(info, /readApprovedUpdate\(/);
  assert.doesNotMatch(info, /origin\/master|fetch origin master/);
  assert.match(apk, /apkGithubBase\(process\.env\.APK_GITHUB_REPO\)/);
  assert.match(apk, /selectApkAsset\(manifest, target, abi\)/);
  assert.doesNotMatch(apk, /s4lfanet\/salfanet-radius/);
});
