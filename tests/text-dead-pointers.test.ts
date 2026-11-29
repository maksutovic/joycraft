import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec: docs/archive/2026-11-29-panel-followups/feature/specs/03-dead-pointers.md
const root = join(__dirname, '..');
const payload = join(root, 'payload');
const flat = (file: string) => readFileSync(join(payload, file), 'utf8').replace(/\s+/g, ' ');
const ENTRY = '.agents/skills/joycraft-entry/SKILL.md';
const SETUP = '.joycraft/references/setup.md';
const VERIFY = '.agents/skills/joycraft-verify/SKILL.md';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

describe('no text points at model or effort choices nothing records', () => {
  it('[AC:spec-3-1] entry, setup and verify drop the unrecorded model and effort reuse', () => {
    for (const file of [ENTRY, SETUP]) {
      const text = flat(file);
      expect(text, file).not.toMatch(/reuses? (the )?explicit,? model/i);
      expect(text, file).not.toMatch(/model, effort, role, concurrency/i);
      expect(text, file).toMatch(/planner, implementer, reviewer, testing, UI and fixture/);
    }
    expect(flat(SETUP)).toMatch(/question[- ]style/);
    expect(flat(VERIFY)).not.toMatch(/project-selected reviewer model/);
    expect(flat(VERIFY)).toMatch(/joycraft-reviewer/);
  });

  it('[AC:spec-3-2] AGENTS.md has no Execution Profile section or markers, and no test slices on it', () => {
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    expect(agents).not.toMatch(/^## Execution Profile/m);
    expect(agents).not.toContain('joycraft:execution-profile');
    const bench = readFileSync(join(root, 'tests/trial-reviewer-bench.test.ts'), 'utf8');
    expect(bench).not.toContain('## Execution Profile');
  });

  it('[AC:spec-3-3] no payload file mentions an execution profile or a recorded effort to reuse', () => {
    const hits = walk(payload)
      .filter((path) => /\.(md|mjs|js|json|ya?ml|txt|sh)$/.test(path))
      .filter((path) => {
        const text = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
        return /execution[- ]profile/i.test(text) || /reuse[^.]{0,80}\beffort\b/i.test(text);
      })
      .map((path) => relative(root, path));
    expect(hits).toEqual([]);
  });
});
