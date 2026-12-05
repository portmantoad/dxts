import assert from 'node:assert/strict';
import { it } from 'node:test';
import { designMd, lintCss, lintSystem, parseSystem, proseSections, resolve, systemCss } from '../src/system.ts';

const doc = {
  $extensions: { 'dev.homunculus': { root: { default: '150%' }, baseline: '{primitive.line.1}',
    contrast: [['semantic.text.default', 'semantic.surface.page', 'body text', 4.5], ['semantic.text.faint', 'semantic.surface.page', 'faint text', 4.5]] } },
  primitive: {
    color: { $type: 'color', paper: { $value: { colorSpace: 'oklch', components: [0.967, 0.011, 89.7], hex: '#f7f4ec' } },
      black: { $value: { colorSpace: 'srgb', components: [0.08, 0.08, 0.08], hex: '#141414' } }, pale: { $value: { colorSpace: 'srgb', components: [0.8, 0.8, 0.8], hex: '#cccccc' } } },
    font: { $type: 'fontFamily', franklin: { $value: ['Libre Franklin', 'sans-serif'] } },
    size: { $type: 'dimension', body: { $value: { value: 0.708333, unit: 'rem' } }, tiny: { $value: { value: 0.5, unit: 'rem' } } },
    line: { $type: 'dimension', '1': { $value: { value: 1, unit: 'rem' } }, odd: { $value: { value: 0.9, unit: 'rem' } } },
    unused: { $type: 'dimension', x: { $value: { value: 3, unit: 'px' } } },
  },
  semantic: {
    surface: { $type: 'color', page: { $value: '{primitive.color.paper}' } },
    text: { $type: 'color', default: { $value: '{primitive.color.black}' }, faint: { $value: '{primitive.color.pale}' }, gone: { $value: '{primitive.color.nope}' } },
    type: { $type: 'typography',
      body: { $value: { fontFamily: '{primitive.font.franklin}', fontSize: '{primitive.size.body}', fontWeight: 400, lineHeight: '{primitive.line.1}', letterSpacing: { value: 0, unit: 'em' } },
        $extensions: { 'dev.homunculus': { baselineShift: { value: 0.125, unit: 'rem' } } } },
      fine: { $value: { fontFamily: '{primitive.font.franklin}', fontSize: '{primitive.size.tiny}', fontWeight: 400, lineHeight: '{primitive.line.odd}', letterSpacing: { value: 0, unit: 'em' } } } },
  },
  component: { button: { $type: 'color', ink: { $value: '{primitive.color.black}' } } },
};

it('tokens load with inherited types, references resolve, and CSS keeps the tiers as var()', () => {
  const sys = parseSystem(doc, 'demo');
  assert.equal(sys.tokens.get('semantic.surface.page')!.type, 'color');
  assert.deepEqual((resolve(sys, '{semantic.surface.page}') as { hex: string }).hex, '#f7f4ec');
  const css = systemCss(sys);
  assert.match(css, /html \{ font-size: 150%; \}/);
  assert.match(css, /--color-paper: #f7f4ec;/);
  assert.match(css, /--surface-page: var\(--color-paper\);/);
  assert.match(css, /--type-body-size: var\(--size-body\);/);
  assert.match(css, /--type-body-shift: 0\.125rem;/);
  assert.match(css, /--font-franklin: "Libre Franklin", sans-serif;/);
});

it('the lint finds broken references, tiers pointing the wrong way, failed contrast, text off the baseline and too small, and unused primitives', () => {
  const kinds = lintSystem(parseSystem(doc, 'demo'), 'a { width: var(--line-1); }').map((f) => `${f.kind}: ${f.detail}`).join('\n');
  assert.match(kinds, /reference: semantic\.text\.gone refers to \{primitive\.color\.nope\}/);
  assert.match(kinds, /tier: component\.button\.ink, a component token, refers to the primitive/);
  assert.match(kinds, /contrast: faint text: semantic\.text\.faint on semantic\.surface\.page is 1\.\d+:1/);
  assert.match(kinds, /baseline: semantic\.type\.fine: line height 21\.6 px is off the 24 px baseline/);
  assert.match(kinds, /size: semantic\.type\.fine is 12 px/);
  assert.match(kinds, /unused: primitive\.unused\.x/);
  assert.doesNotMatch(kinds, /unused: primitive\.line\.1\b/, 'a primitive the stylesheet uses is used');
  assert.doesNotMatch(kinds, /contrast: body text/);
});

it('the stylesheet lint flags raw colours and lengths, and passes tokens, zero, layout arithmetic and kept values', () => {
  const css = [
    'a { color: #141414; }',
    'b { margin: 12px 0 0.5rem; }',
    'c { width: calc(50% - 50vw); grid-template-columns: repeat(12, minmax(0, 1fr)); padding: 0; }',
    'd { color: var(--text-default); top: calc(var(--line-1) * 0.75); }',
    'e { color: #1f3a5f; } /* raw: sample artwork */',
    '@media (max-width: 720px) {',
    'f { font: 400 1rem/1.5 "Courier 10px"; background: rgb(0 0 0); }',
    '/* a comment with 12px in it */',
  ].join('\n');
  const raw = lintCss(css).map((r) => `${r.line}:${r.value}`);
  assert.deepEqual(raw, ['1:#141414', '2:12px', '2:0.5rem', '7:1rem', '7:rgb()']);
});

it('DESIGN.md carries the semantic colours, text styles, spacing and components as front matter, then the prose in the format\'s order', () => {
  const sys = parseSystem(doc, 'demo');
  const md = designMd(sys, '## Overview\n\nHello.\n\n## Colors\n\nInk.', { button: { backgroundColor: '{colors.text-default}' } });
  assert.match(md, /^---\nversion: alpha\nname: demo\n/);
  assert.match(md, /colors:\n {2}surface-page: "#f7f4ec"/);
  assert.match(md, /typography:\n {2}body:\n {4}fontFamily: "Libre Franklin"\n {4}fontSize: 0\.708333rem/);
  assert.match(md, /components:\n {2}button:\n {4}backgroundColor: "\{colors\.text-default\}"/);
  assert.match(md, /---\n\n## Overview/);
  assert.equal(proseSections('## Colors\n## Overview').outOfOrder, true);
  assert.deepEqual(proseSections('## Overview\n## Overview').duplicate, ['Overview']);
});
