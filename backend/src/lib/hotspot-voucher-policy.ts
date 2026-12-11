/**
 * Pure voucher policy arithmetic. No DB, network, credential or router side effects.
 * A caller must supply validated, cumulative accounting (including current sessions).
 * This module is not yet connected to the production authentication path.
 */
export type DurationUnit = 'MINUTES' | 'HOURS' | 'DAYS' | 'MONTHS';
const unitSeconds: Record<DurationUnit, bigint> = {
  MINUTES: 60n, HOURS: 3600n, DAYS: 86400n, MONTHS: 2592000n,
};
const UINT32_MAX = 4294967295n;
const GIGAWORD = 4294967296n;
const UINT64_MAX = GIGAWORD * GIGAWORD - 1n;

export interface VoucherPolicyInput {
  validityValue: number;
  validityUnit: DurationUnit;
  usageQuota: bigint | null;
  usageDuration: number | null;
  usageDurationUnit: DurationUnit;
  firstLoginAt: Date | null;
  expiresAt: Date | null;
  now: Date;
  consumedInputBytes: bigint;
  consumedOutputBytes: bigint;
  consumedSessionSeconds: bigint;
  sharedUsers: number;
}

function durationSeconds(value: number, unit: DurationUnit): bigint {
  if (!Number.isSafeInteger(value) || value <= 0 || !Object.hasOwn(unitSeconds, unit)) {
    throw new Error('Invalid duration');
  }
  return BigInt(value) * unitSeconds[unit];
}

function nonnegative(value: bigint): bigint {
  return value > 0n ? value : 0n;
}

/** RouterOS total input+output quota, encoded without 32-bit truncation. */
export function encodeTotalLimit(bytes: bigint): Record<string, string> {
  if (bytes <= 0n || bytes > UINT64_MAX) throw new Error('Invalid positive quota');
  const low = bytes % GIGAWORD;
  const high = bytes / GIGAWORD;
  return high > 0n
    ? {'Mikrotik-Total-Limit': low.toString(), 'Mikrotik-Total-Limit-Gigawords': high.toString()}
    : {'Mikrotik-Total-Limit': low.toString()};
}

export function evaluateVoucherPolicy(p: VoucherPolicyInput) {
  const validitySeconds = durationSeconds(p.validityValue, p.validityUnit);
  if (!Number.isSafeInteger(p.sharedUsers) || p.sharedUsers < 1 || BigInt(p.sharedUsers) > UINT32_MAX) throw new Error('Invalid device limit');
  if (typeof p.consumedInputBytes !== 'bigint' || typeof p.consumedOutputBytes !== 'bigint' || typeof p.consumedSessionSeconds !== 'bigint' ||
      p.consumedInputBytes < 0n || p.consumedOutputBytes < 0n || p.consumedSessionSeconds < 0n) throw new Error('Invalid or missing accounting');
  if (p.usageQuota !== null && (typeof p.usageQuota !== 'bigint' || p.usageQuota < 0n || p.usageQuota > UINT64_MAX)) throw new Error('Invalid data quota');
  const timeLimit = p.usageDuration === null ? null : durationSeconds(p.usageDuration, p.usageDurationUnit);
  if (!Number.isFinite(p.now.getTime())) throw new Error('Invalid current time');
  if ((p.firstLoginAt === null) !== (p.expiresAt === null)) throw new Error('Inconsistent activation history');
  if (p.firstLoginAt && p.expiresAt &&
      (!Number.isFinite(p.firstLoginAt.getTime()) || !Number.isFinite(p.expiresAt.getTime()) ||
       p.expiresAt <= p.firstLoginAt || p.firstLoginAt > p.now)) throw new Error('Invalid activation history');
  // Existing absolute expiry is authoritative until an audited repair. Never
  // extend a previously activated voucher simply because a profile is edited.
  const remainingValidity = p.expiresAt === null
    ? validitySeconds
    : nonnegative(BigInt(Math.floor((p.expiresAt.getTime() - p.now.getTime()) / 1000)));
  const consumedBytes = p.consumedInputBytes + p.consumedOutputBytes;
  const remainingBytes = p.usageQuota === null ? null : nonnegative(p.usageQuota - consumedBytes);
  const remainingUsageSeconds = timeLimit === null ? null : nonnegative(timeLimit - p.consumedSessionSeconds);
  const reason = remainingValidity === 0n ? 'validity-expired'
    : remainingBytes === 0n ? 'quota-exhausted'
    : remainingUsageSeconds === 0n ? 'usage-exhausted' : null;
  const replies: Record<string, string> = {};
  if (reason === null) {
    const time = remainingUsageSeconds !== null && remainingUsageSeconds < remainingValidity ? remainingUsageSeconds : remainingValidity;
    replies['Session-Timeout'] = (time > UINT32_MAX ? UINT32_MAX : time).toString();
    replies['Port-Limit'] = p.sharedUsers.toString();
    if (remainingBytes !== null) Object.assign(replies, encodeTotalLimit(remainingBytes));
  }
  return { allowed: reason === null, reason, consumedBytes, remainingBytes, remainingUsageSeconds, remainingValidity, replies };
}
