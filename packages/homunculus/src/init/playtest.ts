// The playtest folder `init` writes beside the goals it drafts: a reset before every run, a frozen build to run on, a
// runner with a log per goal, a cloud session's setup.
// Existing files are left alone.
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

export interface PlaytestFolder { written: string[]; kept: string[] }

export async function writePlaytest(o: { out: string; projectDir: string; baseUrl: string }): Promise<PlaytestFolder> {
  const out = resolve(o.out), project = resolve(o.projectDir);
  await mkdir(out, { recursive: true });
  const port = (() => { try { return new URL(o.baseUrl).port || '80'; } catch { return '3000'; } })();
  const scripts = await readFile(join(project, 'package.json'), 'utf8').then((t) => (JSON.parse(t).scripts ?? {}) as Record<string, string>).catch(() => ({} as Record<string, string>));
  const pm = existsSync(join(project, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(project, 'yarn.lock')) ? 'yarn' : 'npm';
  const install = pm === 'pnpm' ? 'pnpm install --frozen-lockfile' : pm === 'yarn' ? 'yarn install --frozen-lockfile' : 'npm ci';
  const toProject = relative(out, project) || '.';
  const head = (what: string) => `#!/bin/sh\n# ${what}\nset -e\nHERE="$(cd "$(dirname "$0")" && pwd)"\n. "$HERE/env.sh"\n`;

  const files: Record<string, { text: string; exec?: boolean }> = {
    'env.sh': { text: `# Where things are on this machine. The goals name them as \${PROJECT_DIR} and \${PLAYTEST_HOME}; homunc fills them
# in from here. A machine's own values go in .env.local (not committed), sourced last.
HERE="\${HERE:-$(cd "$(dirname "$0")" && pwd)}"
export PLAYTEST_HOME="\${PLAYTEST_HOME:-$HERE}"
export PROJECT_DIR="\${PROJECT_DIR:-$(cd "$HERE/${toProject}" && pwd)}"
export APP_URL="\${APP_URL:-${o.baseUrl}}"
export APP_PORT="\${APP_PORT:-${port}}"
# how to run homunculus: an installed homunc, or a checkout beside this project
export HOMUNC="\${HOMUNC:-homunc}"
# where runs, findings and briefs go
export HOMUNCULUS_RUNS="\${HOMUNCULUS_RUNS:-$PLAYTEST_HOME/runs}"
[ -f "$PLAYTEST_HOME/.env.local" ] && . "$PLAYTEST_HOME/.env.local"
true
` },
    '.env.local.example': { text: `# Copy to .env.local (not committed) for this machine's values.
# HOMUNC="pnpm --silent --dir $HOME/homunculus homunc"
# APP_URL=http://localhost:${port}
# HOMUNCULUS_RUNNER=api            # with HOMUNCULUS_ANTHROPIC_API_KEY and HOMUNCULUS_API_BUDGET_USD
` },
    '.gitignore': { text: '.env.local\nlogs/\nruns/\n' },
    'reset.sh': { exec: true, text: head(`Before every run (homunc goals --before-each): the app as the goals expect it at their start. Fill this in:
# restart a test instance of the app, restore the files the goals start from, clear what earlier runs saved. Exit
# non-zero to stop the batch. Point it only at a test instance with test data: personas fill in and submit forms.`) + `
# e.g. the start files, kept in start/ beside the goals:
# rm -rf "$PLAYTEST_HOME/work" && cp -R "$PLAYTEST_HOME/start" "$PLAYTEST_HOME/work"
exit 0
` },
    'serve.sh': { exec: true, text: head(`A frozen build of the app on $APP_PORT, so edits don't reach a running batch (never rebuild under one).`) + `cd "$PROJECT_DIR"
` + (scripts.build && scripts.preview
      ? `${pm} run build >/dev/null
nohup ${pm} run preview -- --port "$APP_PORT" --strictPort > "$PLAYTEST_HOME/app.log" 2>&1 &
`
      : `# Build the app and serve the build in the background on $APP_PORT, for example:
#   npm run build && nohup npx vite preview --port "$APP_PORT" --strictPort > "$PLAYTEST_HOME/app.log" 2>&1 &
echo "serve.sh: fill in how this app is built and served" >&2; exit 1
`) + `for i in $(seq 1 60); do curl -sf "$APP_URL" >/dev/null && break; sleep 0.5; done
curl -sf "$APP_URL" >/dev/null && echo "the app is on $APP_URL" || { echo "serve.sh: the app did not come up (see app.log)" >&2; exit 1; }
` },
    'smoke.sh': { exec: true, text: head(`Before a batch, no model: every goal's start page loads with its setup, its key elements are there, and no check
# holds at the start. Then run one goal at one seed and read it in full before the batch.`) + `$HOMUNC smoke "$PLAYTEST_HOME" --base-url "$APP_URL" --before-each "$PLAYTEST_HOME/reset.sh" "$@"
` },
    'run.sh': { exec: true, text: head(`run.sh <abilities> [seeds] [goal ...]: the goals, one at a time, each with its own log in logs/ (no goals: all of
# them). abilities: typical, teo, marguerite, ren, snapshot-agent, comma-separated. Two seeds is the default: one
# seed swings a goal between rounds on chance. A usage limit or a sign-out stops the batch (exit 75) and prints its
# batch ID; RESUME=<that ID> with the same arguments plays only the runs without a result. MAX_CALLS caps each
# goal's model calls (400 by default).`) + `abilities="\${1:-typical}"; seeds="\${2:-2}"
[ $# -ge 2 ] && shift 2 || shift $#
goals="$*"
[ -n "$goals" ] || goals=$(ls "$PLAYTEST_HOME/goals" | sed -n 's/\\.yaml$//p')
export HOMUNCULUS_BATCH="\${RESUME:-\${HOMUNCULUS_BATCH:-$(date +%Y%m%d-%H%M%S)}}"
mkdir -p "$PLAYTEST_HOME/logs"
failed=0
for g in $goals; do
  log="$PLAYTEST_HOME/logs/$g-$(date +%Y%m%d-%H%M%S).log"
  if $HOMUNC goals "$PLAYTEST_HOME" --base-url "$APP_URL" --abilities "$abilities" --seeds "$seeds" --goal "$g" \\
      --before-each "$PLAYTEST_HOME/reset.sh" --max-calls "\${MAX_CALLS:-400}" \${RESUME:+--resume "$HOMUNCULUS_RUNS"} > "$log" 2>&1; then
    grep -E " seed |Stopped|^Wrote .*goals-|^Resuming" "$log" || true
  else
    code=$?
    grep -E " seed |Stopped|^Wrote .*goals-|^Resuming" "$log" || true
    [ "$code" -eq 75 ] && exit 75
    echo "$g: failed (see $log)"; failed=$((failed + 1))
  fi
done
[ "$failed" -eq 0 ]
` },
    'cloud-setup.sh': { exec: true, text: head(`A fresh cloud session (Ubuntu), with this project and homunculus cloned side by side: their dependencies and
# Playwright's Chromium. The session's network needs Playwright's download hosts (cdn.playwright.dev,
# playwright.download.prss.microsoft.com, playwright.azureedge.net) beside the defaults. Then serve.sh, smoke.sh, and
# one run.sh goal at one seed before a batch.`) + `cd "$PROJECT_DIR" && ${install}
cd "\${HOMUNCULUS_DIR:-$PROJECT_DIR/../homunculus}" && pnpm install --frozen-lockfile && npx playwright install --with-deps chromium
` },
    'README.md': { text: `# Playtests

Persona playtests of this app with homunculus: each goal in \`goals/\` is a job a person might bring to the app, played
by simulated people (\`archetypes/\` say who; the ability profiles typical, teo, marguerite, ren and snapshot-agent say
what they can see and operate) against a running build, with success checked in code. Drafted by \`homunc init\`:
everything starts \`unconfirmed\`; prune, edit, and remove the flag from what you keep.

| File | What it does |
|---|---|
| \`env.sh\` | Where things are on this machine. Goals name paths as \`\${PROJECT_DIR}\` and \`\${PLAYTEST_HOME}\`; a machine's own values go in \`.env.local\` (not committed). |
| \`reset.sh\` | Before every run: the app as the goals expect it. **Fill it in.** |
| \`serve.sh\` | A frozen build of the app on \`$APP_PORT\`. |
| \`smoke.sh\` | Before a batch, no model: every goal's start page, key elements, and no check true at the start. |
| \`run.sh\` | \`run.sh <abilities> [seeds] [goal ...]\`: the goals one at a time, a log per goal in \`logs/\`. |
| \`cloud-setup.sh\` | A fresh cloud session's dependencies; then the same scripts. |

Only point this at a local or staging build with test data: personas fill in and submit forms.

\`\`\`bash
./serve.sh
./smoke.sh
./run.sh typical 1 <one goal>      # read it in full first
./run.sh typical,teo 2
\`\`\`
` },
  };
  const r: PlaytestFolder = { written: [], kept: [] };
  for (const [name, f] of Object.entries(files)) {
    const file = join(out, name);
    if (existsSync(file)) { r.kept.push(name); continue; }
    await writeFile(file, f.text);
    if (f.exec) await chmod(file, 0o755);
    r.written.push(name);
  }
  return r;
}
