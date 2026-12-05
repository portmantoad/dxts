// Bundles @dxts/* internal workspace imports into dist/cli.mjs and dist/index.mjs for standalone npm publishing.
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(realpathSync(join(repoRoot, 'node_modules', 'tsx', 'package.json')));
const { build } = req('esbuild');

const pkgDir = resolve(process.argv[2] ?? '.');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const distDir = join(pkgDir, 'dist');
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const external = [
  ...Object.keys(pkg.dependencies ?? {}),
  'playwright', 'onnxruntime-node', '@huggingface/tokenizers', '@axe-core/playwright',
  '@guidepup/virtual-screen-reader', '@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*',
  '@anthropic-ai/sdk', 'yaml', 'zod',
];

const entries = [];
if (existsSync(join(pkgDir, 'src/cli.ts'))) entries.push({ in: join(pkgDir, 'src/cli.ts'), out: 'cli' });
if (existsSync(join(pkgDir, 'src/index.ts'))) entries.push({ in: join(pkgDir, 'src/index.ts'), out: 'index' });

for (const e of entries) {
  await build({
    entryPoints: [e.in],
    outfile: join(distDir, `${e.out}.mjs`),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external,
    logLevel: 'warning',
  });
}

// Copy stock abilities/*.yaml into dist/../abilities so standalone installs find loadAbility() without the monorepo
const coreAbilities = join(repoRoot, 'packages/core/abilities');
if (existsSync(coreAbilities) && pkg.name !== '@dxts/cli') {
  cpSync(coreAbilities, join(pkgDir, 'abilities'), { recursive: true });
}
for (const doc of ['LICENSE', 'NOTICE']) {
  const src = join(repoRoot, doc);
  if (existsSync(src)) cpSync(src, join(pkgDir, doc));
}
console.log(`Bundled ${pkg.name} into ${distDir}`);
