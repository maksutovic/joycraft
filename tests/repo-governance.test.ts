import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// This repository runs the newest published Joycraft, never the branch build
// (docs/archive/2026-11-29-governance-and-canon, spec 01).
const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const section = (text: string, heading: string) => {
  const start = text.indexOf(`## ${heading}\n`);
  expect(start, `missing ## ${heading}`).toBeGreaterThanOrEqual(0);
  const end = text.indexOf('\n## ', start + 3);
  return text.slice(start, end < 0 ? undefined : end);
};

describe('this repository is governed by the published release', () => {
  it('[AC:no-self-link] has no self-link, and pnpm jc runs the branch build', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.devDependencies?.joycraft).toBeUndefined();
    expect(pkg.scripts?.jc).toBe('node dist/cli.js');
    const lock = read('pnpm-lock.yaml');
    expect(lock).not.toMatch(/^\s+joycraft:\s*\n\s+specifier: 'link:'/m);
    expect(lock).not.toMatch(/joycraft@link:/);
  });

  it('[AC:rules-published-release] Rules name the npm release and never the branch update', () => {
    const agents = read('AGENTS.md');
    const rules = section(agents, 'Rules');
    expect(rules).not.toContain('dist/cli.js update');
    expect(rules).toContain('npx joycraft@latest update . --yes');
    expect(rules).toContain('pnpm jc');
    expect(rules).toContain('scripts/trial/fixture.mjs');
    const commands = section(agents, 'Commands');
    expect(commands).toContain('pnpm jc init /tmp/test-project --yes');
    expect(commands).not.toContain('node dist/cli.js init');
  });

  it('[AC:bare-npx-trap] Rules and dangerous assumptions warn that bare npx joycraft runs the branch here', () => {
    expect(section(read('AGENTS.md'), 'Rules')).toContain('a bare `npx joycraft` here runs the branch build');
    expect(read('docs/context/dangerous-assumptions.md')).toMatch(/^\| A bare `npx joycraft` in this repo runs the npm release \|/m);
  });

  it('[AC:payload-not-instructions] Rules say payload/ is the product, not instructions', () => {
    const rules = section(read('AGENTS.md'), 'Rules');
    expect(rules).toMatch(/`payload\/` is the product[^\n]*not instructions/);
  });

  it('[AC:decision-superseded] the decision log supersedes the 2026-11-27 dogfood row', () => {
    const rows = read('docs/context/decision-log.md').split('\n').filter((line) => line.startsWith('| 2026-'));
    const current = rows.findIndex((line) => /^\| 2026-11-29 \|[^\n]*published release/.test(line));
    const old = rows.find((line) => line.includes('The maintainer runs the release being built'));
    // Newest first: later decisions go above both.
    expect(current).toBeGreaterThan(-1);
    expect(current).toBeLessThan(rows.indexOf(old!));
    expect(old).toMatch(/Superseded 2026-11-29 \|$/);
  });
});
