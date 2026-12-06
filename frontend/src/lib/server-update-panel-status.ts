export type UpdatePhase = 'idle' | 'running' | 'done' | 'error';
export type UpdatePanelStatus = { phase: UpdatePhase; step?: string; stepLabel?: string; targetCommit?: string; newCommit?: string; error?: string };
const sha = /^[a-f0-9]{40}$/;
export function validUpdatePanelStatus(value: unknown): value is UpdatePanelStatus {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.phase === 'idle') return true;
  if (!['running','done','error'].includes(String(v.phase)) || typeof v.targetCommit !== 'string' || !sha.test(v.targetCommit)) return false;
  return v.phase !== 'done' || (v.step === 'complete' && v.newCommit === v.targetCommit);
}
export function canConfirmUpdate(input: { fresh: boolean; phase?: UpdatePhase; checking: boolean; pending: boolean; ready?: boolean; hasUpdate?: boolean; target?: string; installed?: string }): boolean {
  return input.fresh && input.phase !== 'running' && !input.checking && !input.pending && !!input.ready && !!input.hasUpdate &&
    typeof input.target === 'string' && sha.test(input.target) && input.target !== input.installed;
}
