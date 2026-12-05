// One JSON line per verdict in runs/triage.jsonl; the latest verdict on an id counts.
import { appendFile, readFile } from 'node:fs/promises';

export type Verdict = 'real' | 'noise';
export interface TriageEntry { id: string; kind: 'finding' | 'run'; verdict: Verdict; note?: string; at: string }

export async function readTriage(path: string): Promise<Map<string, TriageEntry>> {
  const text = await readFile(path, 'utf8').catch(() => '');
  const latest = new Map<string, TriageEntry>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as TriageEntry;
    latest.set(e.id, e);
  }
  return latest;
}

export async function logTriage(path: string, e: Omit<TriageEntry, 'at'>): Promise<TriageEntry> {
  const entry = { ...e, at: new Date().toISOString() };
  await appendFile(path, `${JSON.stringify(entry)}\n`);
  return entry;
}

export function triagePrecision(log: Map<string, TriageEntry>): { real: number; reviewed: number } {
  const findings = [...log.values()].filter((e) => e.kind === 'finding');
  return { real: findings.filter((e) => e.verdict === 'real').length, reviewed: findings.length };
}
