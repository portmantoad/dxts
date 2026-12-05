// Shared --json and --fail-on threshold helper for CI checks across cardshark and peeper.
export type FailLevel = 'firm' | 'any' | 'none';

export function parseFailOn(raw: string | undefined, fallback: FailLevel): FailLevel {
  if (!raw) return fallback;
  if (raw === 'firm' || raw === 'blocking' || raw === 'major') return 'firm';
  if (raw === 'any' || raw === 'soft' || raw === 'minor') return 'any';
  if (raw === 'none' || raw === 'off') return 'none';
  throw new Error(`--fail-on must be firm (or blocking), any (or soft), or none — got "${raw}"`);
}

export function shouldFail(counts: { firm: number; soft?: number }, level: FailLevel): boolean {
  if (level === 'none') return false;
  if (level === 'firm') return counts.firm > 0;
  return counts.firm + (counts.soft ?? 0) > 0;
}
