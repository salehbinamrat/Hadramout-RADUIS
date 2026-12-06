import { createHash } from 'node:crypto';

export const SERVER_REPOSITORY = 'salehbinamrat/Hadramout-RADUIS';
export const SERVER_ORIGIN = 'https://github.com/' + SERVER_REPOSITORY + '.git';
export const APPROVAL_TAG = 'server-approved';
export const MANIFEST_NAME = 'hadramout-server-update.json';
export const FULL_SHA = /^[a-f0-9]{40}$/;
export const SHA256 = /^[a-f0-9]{64}$/;
export interface ServerApproval {
  repository: string; branch: 'main'; commit: string; tree: string; archiveSha256: string;
  schemaPolicy: 'unchanged'; labAccepted: true;
}
export function parseServerApproval(value: unknown): ServerApproval | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.repository !== SERVER_REPOSITORY || v.branch !== 'main' ||
      typeof v.commit !== 'string' || !FULL_SHA.test(v.commit) ||
      typeof v.tree !== 'string' || !FULL_SHA.test(v.tree) ||
      typeof v.archiveSha256 !== 'string' || !SHA256.test(v.archiveSha256) ||
      v.schemaPolicy !== 'unchanged' || v.labAccepted !== true) return null;
  return { repository: SERVER_REPOSITORY, branch: 'main', commit: v.commit, tree: v.tree,
    archiveSha256: v.archiveSha256, schemaPolicy: 'unchanged', labAccepted: true };
}
const assetUrl = 'https://github.com/' + SERVER_REPOSITORY + '/releases/download/' + APPROVAL_TAG + '/' + MANIFEST_NAME;
export function verifyApprovalAsset(metadata: unknown, bytes: Uint8Array): ServerApproval | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const a = metadata as Record<string, unknown>;
  if (a.name !== MANIFEST_NAME || a.browser_download_url !== assetUrl ||
      a.size !== bytes.length || bytes.length < 1 || bytes.length > 16384 ||
      a.digest !== 'sha256:' + createHash('sha256').update(bytes).digest('hex')) return null;
  try { return parseServerApproval(JSON.parse(new TextDecoder().decode(bytes))); } catch { return null; }
}
export async function fetchServerApproval(): Promise<ServerApproval | null> {
  try {
    const res = await fetch('https://api.github.com/repos/' + SERVER_REPOSITORY + '/releases/tags/' + APPROVAL_TAG,
      { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    const release = await res.json();
    if (release.tag_name !== APPROVAL_TAG || release.target_commitish !== 'main' ||
        release.draft !== false || release.prerelease !== false || !release.published_at || !Array.isArray(release.assets)) return null;
    const assets = release.assets.filter((a: any) => a?.name === MANIFEST_NAME);
    if (assets.length !== 1) return null;
    const a = assets[0];
    if (a.browser_download_url !== assetUrl || !Number.isSafeInteger(a.size) || a.size < 1 || a.size > 16384 ||
        typeof a.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return null;
    const file = await fetch(assetUrl, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!file.ok || !file.url.startsWith('https:')) return null;
    const reader = file.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > a.size) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    return verifyApprovalAsset(a, Buffer.concat(chunks));
  } catch { return null; }
}
export function matchesApproval(a: ServerApproval | null, commit: unknown, digest: unknown): boolean {
  return !!a && a.commit === commit && a.archiveSha256 === digest;
}
export function verifyApprovedHistory(git: (args: string[]) => string, local: string, main: string, a: ServerApproval): boolean {
  if (!FULL_SHA.test(local) || !FULL_SHA.test(main) || local === a.commit) return false;
  try {
    git(['merge-base','--is-ancestor',a.commit,main]);
    git(['merge-base','--is-ancestor',local,a.commit]);
    return git(['rev-parse',a.commit+'^{tree}']).trim() === a.tree;
  } catch { return false; }
}
export const UPDATE_STEPS = ['preflight','verify','stage','backup','switch','health','rollback'] as const;
const names: Record<string,string> = { preflight:'فحص التوافق والمساحة',verify:'التحقق من المصدر والحزمة',stage:'تجهيز الإصدار الجديد',
 backup:'النسخ الاحتياطي واختبار الاستعادة',switch:'تبديل الإصدار',health:'فحص صحة النظام',rollback:'استعادة الإصدار السابق',complete:'اكتمل التحقق' };
const errors: Record<string,string> = { preflight:'البيئة أو المساحة أو التوافق غير مناسب.',verify:'تعذر إثبات المصدر أو سلامة الحزمة.',
 stage:'فشل التجهيز؛ لم يتم تبديل النسخة.',backup:'فشل النسخ أو اختبار الاستعادة؛ أوقف التحديث.',switch:'تعذر تبديل الإصدار.',
 health:'فشل فحص الصحة.',rollback:'تعذرت الاستعادة؛ يلزم تدخل مسؤول الخادم.',interrupted:'توقف التحديث قبل اكتماله.',
 recovered:'فشل التحديث وأعيد الإصدار السابق واجتاز فحص الصحة.' };
export function publicUpdateStatus(raw: unknown) {
  if (!raw || typeof raw !== 'object') return { phase:'idle' };
  const v = raw as Record<string,unknown>;
  if (typeof v.phase !== 'string' || !['running','done','error'].includes(v.phase) ||
      typeof v.step !== 'string' || !Object.hasOwn(names,v.step) ||
      typeof v.targetCommit !== 'string' || !FULL_SHA.test(v.targetCommit)) return { phase:'idle' };
  if (v.phase === 'done' && (v.step !== 'complete' || v.newCommit !== v.targetCommit)) return { phase:'error',step:'health',targetCommit:v.targetCommit,error:'لم يثبت نجاح فحص الصحة.' };
  return { phase:v.phase,step:v.step,stepLabel:names[v.step],targetCommit:v.targetCommit,
    ...(typeof v.localCommit === 'string' && FULL_SHA.test(v.localCommit) ? {localCommit:v.localCommit}:{}),
    ...(v.phase === 'done' ? {newCommit:v.targetCommit}:{}),
    ...(v.phase === 'error' ? {error:errors[typeof v.errorCode === 'string' && Object.hasOwn(errors,v.errorCode) ? v.errorCode:v.step] || 'تعذر إكمال التحديث.'}:{}),
    ...(Number.isSafeInteger(v.startedAt)?{startedAt:v.startedAt}:{}),
    ...(Number.isSafeInteger(v.finishedAt)?{finishedAt:v.finishedAt}:{}) };
}
