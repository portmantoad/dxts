import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { lintTokens, loadTokens, toCss } from '../src/tokens.ts';

const set = (over: Record<string, unknown>) => ({
  color: { ground: { $type: 'color', $value: '#FFFFFF' }, surface: { $type: 'color', $value: '#FFFFFF' }, ink: { $type: 'color', $value: '#111111' }, 'ink-muted': { $type: 'color', $value: '#555555' },
    accent: { $type: 'color', $value: '#1D6B47' }, 'accent-ink': { $type: 'color', $value: '#FFFFFF' }, focus: { $type: 'color', $value: '#0B57D0' }, 'field-border': { $type: 'color', $value: '#767676' }, ...((over.color as object) ?? {}) },
  font: { body: { $type: 'fontFamily', $value: ['IBM Plex Sans', 'sans-serif'] } },
  size: { 'text-sm': { $type: 'dimension', $value: '14px' }, 'text-base': { $type: 'dimension', $value: '16px' }, 'control-height': { $type: 'dimension', $value: '44px' },
    'control-height-compact': { $type: 'dimension', $value: '36px' }, 'focus-width': { $type: 'dimension', $value: '3px' }, ...((over.size as object) ?? {}) },
  radius: { sm: { $type: 'dimension', $value: '4px' }, md: { $type: 'dimension', $value: '8px' } },
  state: { selected: { background: { $type: 'color', $value: '{color.ink}' }, text: { $type: 'color', $value: '#FFFFFF' }, marker: { $type: 'other', $value: 'none' } } },
  ...over.extra as object,
});

it('a sound set passes; the tokens of a dense dark set fail on contrast, selection by colour alone, focus, size and the median look', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-tokens-'));
  try {
    await writeFile(join(dir, 'good.tokens.json'), JSON.stringify(set({})));
    await writeFile(join(dir, 'bad.tokens.json'), JSON.stringify({ ...set({ color: { 'ink-muted': { $type: 'color', $value: '#BBBBBB' }, accent: { $type: 'color', $value: '#6366F1' }, focus: { $type: 'color', $value: '#EEEEEE' } },
      size: { 'text-base': { $type: 'dimension', $value: '13px' }, 'focus-width': { $type: 'dimension', $value: '1px' }, 'control-height': { $type: 'dimension', $value: '30px' } } }),
      font: { body: { $type: 'fontFamily', $value: ['Inter', 'sans-serif'] } },
      state: { selected: { background: { $type: 'color', $value: '#F4F4F4' }, text: { $type: 'color', $value: '#111111' }, marker: { $type: 'other', $value: 'none' } } } }));
    const good = lintTokens(await loadTokens(join(dir, 'good.tokens.json')));
    assert.deepEqual(good.filter((f) => f.strength === 'firm'), [], JSON.stringify(good));
    const bad = await loadTokens(join(dir, 'bad.tokens.json'));
    const kinds = new Set(lintTokens(bad).map((f) => f.kind));
    for (const k of ['contrast', 'selected by colour alone', 'focus', 'small text', 'small target', 'median look']) assert.ok(kinds.has(k as never), k);
    assert.match(toCss(bad), /--color-accent: #6366F1;/);
    assert.match(toCss(bad), /--font-body: Inter, sans-serif;/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
