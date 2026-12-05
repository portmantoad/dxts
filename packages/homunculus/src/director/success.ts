// Success checks run by the harness after every action.
// A model never judges success.
import type { Page } from 'playwright';
import type { SuccessCheck } from '@dxts/core/types.ts';
import { matchRequest, requestsOf } from './requests.ts';

export function successProblem(check: unknown, where = 'success'): string | undefined {
  if (!check || typeof check !== 'object') return `${where} is not a check`;
  const c = check as Record<string, unknown>;
  const text = (k: string) => typeof c[k] === 'string' && c[k] !== '';
  const KINDS = 'url (matches), dom (selector), api (request), state (expression), screen (id, label or text), all or any (checks)';
  switch (c.kind) {
    case 'url': if (!text('matches')) return `${where}: kind url needs matches, a pattern for the URL`; try { new RegExp(c.matches as string); } catch { return `${where}: matches isn't a valid pattern`; } return undefined;
    case 'dom': return text('selector') ? undefined : `${where}: kind dom needs selector`;
    case 'api': return text('request') ? undefined : `${where}: kind api needs request, a pattern for the request's URL`;
    case 'state': return text('expression') ? undefined : `${where}: kind state needs expression`;
    case 'screen': return text('id') || text('label') || text('text') ? undefined : `${where}: kind screen needs id, label or text`;
    case 'all': case 'any':
      if (!Array.isArray(c.checks) || !c.checks.length) return `${where}: kind ${c.kind} needs checks, a list`;
      for (const [i, x] of c.checks.entries()) { const p = successProblem(x, `${where}.checks[${i}]`); if (p) return p; }
      return undefined;
    default: return `${where}: ${c.kind === undefined ? `no kind (${Object.keys(c).join(', ') || 'empty'})` : `kind ${String(c.kind)} is unknown`}; one of ${KINDS}`;
  }
}

export async function checkSuccess(page: Page, check: SuccessCheck): Promise<boolean> {
  switch (check.kind) {
    case 'url':
      return new RegExp(check.matches).test(page.url());
    case 'dom': {
      // A hidden element (a template, a closed panel) is not success.
      const el = page.locator(check.selector).filter({ visible: true }).first();
      if ((await el.count()) === 0) return false;
      return check.text === undefined || (await el.innerText()).includes(check.text);
    }
    case 'all':
      for (const c of check.checks) if (!(await checkSuccess(page, c))) return false;
      return true;
    case 'any':
      for (const c of check.checks) if (await checkSuccess(page, c)) return true;
      return false;
    case 'state':
      // Written by the goal's author, never by a model.
      try { return Boolean(await page.evaluate(check.expression)); } catch { return false; }
    case 'api': {
      const log = requestsOf(page);
      if (!log) throw new Error('an api check needs the request log: logRequests(context) when the page is made');
      return matchRequest(log, check) !== undefined;
    }
    case 'screen':
      throw new Error('a screen check reads a native app\'s accessibility tree: the goal\'s start must be an ios-app:// or android-app:// link');
  }
}
