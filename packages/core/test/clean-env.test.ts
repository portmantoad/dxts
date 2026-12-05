import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanEnv } from '@dxts/core/runners/claude-cli.ts';

const caller = { PATH: '/bin', HOME: '/home/u', CLAUDE_CODE_USER_EMAIL: 'someone@example.com', CLAUDE_CODE_SESSION_ID: 's-1',
  ANTHROPIC_BASE_URL: 'https://proxy.example', CLAUDE_SESSION_INGRESS_TOKEN_FILE: '/run/token', HTTPS_PROXY: 'http://p:1' };

test('on a machine of its own, the login variables and the identity stay out', () => {
  const env = cleanEnv(caller);
  assert.equal(env.PATH, '/bin');
  for (const k of ['CLAUDE_CODE_USER_EMAIL', 'CLAUDE_CODE_SESSION_ID', 'ANTHROPIC_BASE_URL', 'CLAUDE_SESSION_INGRESS_TOKEN_FILE', 'HTTPS_PROXY']) assert.equal(env[k], undefined, k);
});

test('on a cloud session the login and proxy pass, the identity still does not', () => {
  const env = cleanEnv({ ...caller, CLAUDE_CODE_REMOTE: 'true' });
  assert.equal(env.ANTHROPIC_BASE_URL, 'https://proxy.example');
  assert.equal(env.CLAUDE_SESSION_INGRESS_TOKEN_FILE, '/run/token');
  assert.equal(env.HTTPS_PROXY, 'http://p:1');
  assert.equal(env.CLAUDE_CODE_USER_EMAIL, undefined);
  assert.equal(env.CLAUDE_CODE_SESSION_ID, undefined);
});

test('HOMUNCULUS_CLEANROOM_PASS adds names, but never the email', () => {
  const env = cleanEnv({ ...caller, EXTRA_LOGIN: 'x', HOMUNCULUS_CLEANROOM_PASS: 'EXTRA_LOGIN, CLAUDE_CODE_USER_EMAIL' });
  assert.equal(env.EXTRA_LOGIN, 'x');
  assert.equal(env.CLAUDE_CODE_USER_EMAIL, undefined);
});
