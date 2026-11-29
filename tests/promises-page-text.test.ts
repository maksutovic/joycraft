import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec: docs/features/2026-11-29-promises-page/specs/01-run-promises.md
const payload = join(__dirname, '..', 'payload');
const flat = (file: string) => readFileSync(join(payload, file), 'utf8').replace(/\s+/g, ' ');

describe('promises page text', () => {
  it('[AC:spec-1-8] session end holds the push on a broken promise', () => {
    const skill = flat('.agents/skills/joycraft-session-end/SKILL.md');
    const push = skill.slice(skill.indexOf('## One push'));
    const hold = push.split('. ').find(sentence => /`promise` finding/.test(sentence));
    expect(hold, 'One push names the promise finding').toBeDefined();
    expect(push).toMatch(/`promise` finding[^.]*(stop|hold)[^.]*push/i);
    expect(push).toMatch(/fix it in one more spec/i);
    expect(push).toMatch(/open the PR anyway/i);
    expect(push).toMatch(/remove the promise/i);
    expect(push).toMatch(/no `promise` finding[^.]*push/i);
    // close.mjs prints the hold, so the agent stops before pushing.
    const close = readFileSync(join(payload, '.joycraft', 'runtime', 'close.mjs'), 'utf8');
    expect(close).toMatch(/promiseChecks/);
    expect(close).toMatch(/Hold the push/);
  });
});
