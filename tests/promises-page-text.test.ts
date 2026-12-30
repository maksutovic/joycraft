import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyInstall, planInstall } from '../src/install-v1.js';

// Specs: docs/features/2026-11-29-promises-page/specs/01-run-promises.md, 02-promises-page.md
const payload = join(__dirname, '..', 'payload');
const flat = (file: string) => readFileSync(join(payload, file), 'utf8').replace(/\s+/g, ' ');

describe('promises page text', () => {
  // Spec: docs/features/2026-11-29-promises-trial-fixes/specs/02-hold-order.md
  it('[AC:spec-2-4] session end holds the push on a broken promise and closes again after the answer', () => {
    const skill = flat('.agents/skills/joycraft-session-end/SKILL.md');
    const push = skill.slice(skill.indexOf('## One push'));
    const hold = push.split('. ').find(sentence => /`promise` finding/.test(sentence));
    expect(hold, 'One push names the promise finding').toBeDefined();
    expect(push).toMatch(/`promise` finding[^.]*(stop|hold)[^.]*push/i);
    expect(hold).toMatch(/fix it in one more spec/i);
    expect(hold).toMatch(/change or remove the promise/i);
    expect(hold).toMatch(/open the PR anyway \(`--accept-promise <page>:<line>`\)/i);
    expect(hold).toMatch(/then rerun `close\.mjs`/i);
    expect(push).toMatch(/no `promise` finding[^.]*push/i);
    // close.mjs prints the hold, so the agent stops before pushing.
    const close = readFileSync(join(payload, '.joycraft', 'runtime', 'close.mjs'), 'utf8');
    expect(close).toMatch(/promiseChecks/);
    expect(close).toMatch(/Hold the push/);
  });

  it('[AC:spec-2-1] knowledge routes promises', () => {
    const knowledge = flat('.joycraft/references/knowledge.md');
    expect(knowledge).toMatch(/\| Promise: a standing guarantee about the product and the command that checks it \| [^|]* \| The promises page, default `<paths\.context>\/promises\.md` \|/);
    expect(knowledge).toContain('`| Promise | Check | Why |`');
    expect(knowledge).toMatch(/\| Promise \| Check \| Why \| \|---\|---\|---\| \| [^|]+ \| `[^`]+` \| [^|]+ \|/);
  });

  // Spec: docs/features/2026-11-29-promises-trial-fixes/specs/01-setup-proposal.md
  it('[AC:spec-1-1] [AC:spec-1-2] [AC:spec-1-3] setup proposes only promises the gate does not check, each run first', () => {
    const setup = flat('.joycraft/references/setup.md');
    const propose = setup.slice(setup.indexOf('3. **Propose.**'), setup.indexOf('4. **Show, then write.**'));
    const bullet = propose.slice(propose.indexOf('**Promises**'), propose.indexOf(' - **', propose.indexOf('**Promises**')));
    expect(bullet.match(/\. /g) ?? [], 'one sentence').toHaveLength(0);
    expect(bullet).toMatch(/propose a promise only for a guarantee the project states, or CI checks, that the test gate \(`tests\.gate`\) does not cover, never a check the gate already runs/);
    expect(bullet).not.toMatch(/already keeps/);
    expect(bullet).toMatch(/run each command on the current checkout before you propose it, and drop one that fails or needs local env or gitignored files/);
    expect(bullet).toMatch(/write the promises page and its map row only on a yes/);
    expect(bullet).toMatch(/with none left, propose none and say nothing about promises/);
  });

  it('[AC:spec-2-3] close proposes a promise from a level-setting goal', () => {
    const skill = flat('.agents/skills/joycraft-session-end/SKILL.md');
    const rule = skill.slice(skill.indexOf('At feature close'), skill.indexOf('When every spec of the queue is done'));
    expect(rule).toMatch(/brief `Done when` line that sets a level that should keep holding, propose one promise row with its command and the measured value/);
    expect(rule).toMatch(/write it only on a yes/);
    expect(rule).toMatch(/With no such line, ask no question/);
    // It comes before close.mjs, which archives the brief and commits the new row.
    expect(skill.indexOf('At feature close')).toBeLessThan(skill.indexOf('close.mjs --feature'));
  });

  it('[AC:spec-1-4] promise commands need no local env', () => {
    expect(flat('.joycraft/references/knowledge.md')).toContain('A Check must pass on a clean checkout with no local env files.');
  });

  it('[AC:spec-2-4] the map row reads when a promise is changed or added', () => {
    expect(flat('.joycraft/references/knowledge.md')).toContain('Its map row reads "Changing anything a promise covers, or adding a promise".');
  });

  it('[AC:spec-2-5] the reviewer agent has no promise wording', () => {
    expect(flat('.claude/agents/joycraft-reviewer.md')).not.toMatch(/promise/i);
  });

  it('[AC:spec-2-6] init writes no page', () => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-promises-'));
    try {
      writeFileSync(join(dir, 'package.json'), '{"name":"app"}\n');
      applyInstall(planInstall(dir, ['claude', 'codex']));
      const files = readdirSync(dir, { recursive: true, encoding: 'utf8' });
      expect(files.length).toBeGreaterThan(5);
      expect(files.filter(file => /promises\.md$/.test(file))).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('[AC:spec-4-2] the 32 KB promise names the Codex read limit', () => {
    // Spec: docs/features/2026-11-29-promises-page/specs/04-review-follow-ups.md
    for (const text of [flat('.joycraft/references/knowledge.md'), readFileSync(join(__dirname, '..', 'docs', 'context', 'promises.md'), 'utf8')]) {
      expect(text).toContain('Codex stops reading AGENTS.md at 32,768 bytes');
      expect(text).not.toMatch(/Codex drops/);
    }
  });

  it('the standing check text names its command, where it runs, and how to prove the screens check', () => {
    const text = flat('.joycraft/references/standing-check.md');
    expect(text).toContain('`node .joycraft/runtime/standing.mjs`');
    expect(text).toMatch(/\*\*CI:\*\* each pull request and the main branch/);
    expect(text).toMatch(/When a push to main deploys by itself/);
    expect(text).toMatch(/\*\*Before a push, on the user's yes:\*\*.*core\.hooksPath.*commit first/);
    expect(text).toMatch(/sign-in service are counted apart/);
    expect(text).toMatch(/Prove that it can fail/);
    // The Why cell that the text teaches is the one the runtime reads.
    const why = /`(Known problem until )<YYYY-MM-DD>/.exec(text)?.[1];
    expect(readFileSync(join(payload, '.joycraft/runtime/cleanup.mjs'), 'utf8').toLowerCase()).toContain((why ?? 'missing').toLowerCase());
    expect(flat('.joycraft/references/setup.md')).toMatch(/\*\*Standing check\*\*: ask once/);
  });
});
