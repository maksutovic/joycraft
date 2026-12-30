import { mkdtempSync, rmSync, symlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped runtime module
import { checkWiring, managedBlock, managedState } from '../payload/.joycraft/runtime/wiring.mjs';
// @ts-expect-error untyped runtime module
import { entryReport } from '../payload/.joycraft/runtime/entry-check.mjs';

const oldBlock = '<!-- joycraft:managed -->\n- An older line.\n<!-- /joycraft:managed -->';
const example = '```md\n<!-- joycraft:managed -->\n- Example\n<!-- /joycraft:managed -->\n```\n';

// Findings from the 2.0 improvement hunt (Gemini Neon B1, B2).
describe('AGENTS.md scan', () => {
  it('stays fast on an HTML line followed by spaces and a lone <', () => {
    const start = performance.now();
    managedState('<p>x</p>' + ' '.repeat(60) + '<');
    expect(performance.now() - start).toBeLessThan(50);
  });

  it('does not treat markers after an inline <pre> as an owned block', () => {
    const state = managedState('<img src="x"> <pre>\n<!-- joycraft:managed -->\n- fake\n<!-- /joycraft:managed -->\n</pre>\n');
    expect(state.ambiguous).toBe(true);
  });

  // Group B fuzz: a marker at column one ends the list item, so its fence closes early
  // and the second pair is code. The update must not write there.
  it('leaves a list-item fence that a marker line breaks to the owner', () => {
    const state = managedState("# Project\n\n- Setup notes\n  ```\n<!-- joycraft:managed -->\n- old Joycraft line\n<!-- /joycraft:managed -->\n  ```\n<!-- joycraft:managed -->\n- OWNER EXAMPLE TEXT\n<!-- /joycraft:managed -->\n");
    expect(state.ambiguous).toBe(true);
  });

  it('does not report a fenced copy of the current block as wired', () => {
    expect(managedState('```markdown\n' + managedBlock + '\n```\n').state).toBe('none');
  });

  it.each([
    ['a fence indented four spaces in a list', '1. Run:\n\n    ```bash\n    make verify\n    ```\n\n'],
    ['a deeper list fence', '- a\n  - b\n\n      ~~~\n      x\n\n      y\n      ~~~\n'],
    ['a bullet that starts with a placeholder', '- <folder>/ is read-only: report it.\n- <your name> signs.\n'],
    ['a bullet that starts with a one-line element', '- <kbd>Ctrl</kbd> stops it.\n- <kbd>Q</kbd> quits.\n'],
  ])('knows that the block below %s is live text', (_, above) => {
    expect(managedState(`# A\n\n${above}\n${oldBlock}\n`)).toMatchObject({ state: 'changed', range: {} });
  });

  it.each([
    ['a four-space fence that a line leaves', '1. Run:\n\n    ```bash\n   make verify\n    ```\n\n'],
    ['a four-space fence closed at another indentation', '1. Run:\n\n    ```bash\n     ```\n    ```\n\n'],
    ['a list fence closed deeper, then opened again', '- Run:\n\n  ```bash\n    ```\n  ```\n\n'],
    ['a four-space fence with no end', '1. Run:\n\n    ```bash\n    make verify\n\n'],
    ['a bullet whose tag closes later', '- <example> Copy this:\n\n</example>\n'],
    ['a bullet with a block element', '- <details> More\n\n'],
    ['a bullet with a tag alone', '- <folder>\n'],
  ])('still leaves an old block below %s to the owner', (_, above) => {
    expect(managedState(`# A\n\n${above}${oldBlock}\n`)).toMatchObject({ state: 'changed', ambiguous: true });
    expect(managedState(`# A\n\n${above}${example}`).range).toBeUndefined();
  });

  const project = (text: string, target = 'AGENTS.md') => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-scan-')));
    writeFileSync(join(dir, target), text);
    if (target !== 'AGENTS.md') symlinkSync(target, join(dir, 'AGENTS.md'));
    return dir;
  };
  const ids = (items: { check: string }[]) => items.map(item => item.check);

  it('reports the exact current block below an unclear layout as advice, never as a finding', () => {
    const dir = project(`# A\n\n- ~~~sh\n  make\n  ~~~\n\n${managedBlock}\n\n## Context Map\n\n| Read when | Page |\n|---|---|\n| Always | [a](docs/a.md) |\n`);
    try {
      const result = checkWiring(dir);
      expect(result.wired).toBe(true);
      expect(ids(result.advice)).toEqual(['managed-block-doubt']);
      expect(ids(entryReport({ root: dir }).findings)).not.toContain('managed-block-ambiguous');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each([
    ['an older block', oldBlock],
    ['loose 1.x lines', '- First action in each session: run\n  `node .joycraft/runtime/update-check.mjs check`. If it prints JSON, follow'],
  ])('every check leaves %s in a linked AGENTS.md to the owner', (_, text) => {
    const dir = project(`# A\n\n${text}\n`, 'RULES.md');
    try {
      for (const findings of [checkWiring(dir).findings, entryReport({ root: dir }).findings]) {
        expect(findings).toContainEqual(expect.objectContaining({ check: 'entry-file-linked', fix: expect.stringMatching(/only on their yes/) }));
        expect(ids(findings)).not.toContain('managed-block');
        expect(ids(findings)).not.toContain('loose-joycraft-lines');
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('does not read an owner sentence about update-check as loose Joycraft lines', () => {
    expect(managedState('# A\n\n- Never run `node .joycraft/runtime/update-check.mjs check` on the air-gapped builds.\n').state).toBe('none');
    expect(managedState('# A\n\n- First action in each session: run\n  `node .joycraft/runtime/update-check.mjs check`.\n').state).toBe('loose');
  });

  it('runs a runtime script started through a symbolic link', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-link-')));
    try {
      const link = join(dir, 'runtime');
      symlinkSync(join(process.cwd(), 'payload/.joycraft/runtime'), link);
      const out = spawnSync(process.execPath, [join(link, 'wiring.mjs'), '--help'], { encoding: 'utf8' });
      expect(out.stdout + out.stderr).not.toBe('');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
