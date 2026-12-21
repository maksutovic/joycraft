import { mkdtempSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped runtime module
import { managedBlock, managedState } from '../payload/.joycraft/runtime/wiring.mjs';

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
