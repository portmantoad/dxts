import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseFailOn, shouldFail } from '@dxts/core/ci.ts';

it('--fail-on levels: firm fails only on firm findings, any on either, none never', () => {
  assert.equal(parseFailOn(undefined, 'firm'), 'firm');
  assert.equal(parseFailOn('blocking', 'none'), 'firm');
  assert.equal(parseFailOn('soft', 'none'), 'any');
  assert.equal(parseFailOn('off', 'firm'), 'none');
  assert.throws(() => parseFailOn('maybe', 'firm'), /--fail-on must be/);
  assert.equal(shouldFail({ firm: 0, soft: 3 }, 'firm'), false);
  assert.equal(shouldFail({ firm: 1, soft: 0 }, 'firm'), true);
  assert.equal(shouldFail({ firm: 0, soft: 3 }, 'any'), true);
  assert.equal(shouldFail({ firm: 9, soft: 9 }, 'none'), false);
});
