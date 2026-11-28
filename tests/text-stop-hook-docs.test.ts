import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('stop-hook docs (2026-11-28 spec 12)', () => {
  it('[AC:spec-12-1] the gate comment, gates.md and the decision log describe the person-only release on a repeated stop', () => {
    const gate = read('payload/.joycraft/runtime/gate.mjs');
    expect(gate).not.toContain('a repeated one only gets one more line');
    expect(gate).toMatch(/repeated stop lets the agent stop when every remaining problem needs a person/);

    const gates = read('payload/.joycraft/references/gates.md');
    const hook = gates.slice(gates.indexOf('## The Stop hook'), gates.indexOf('## Turn the gates on'));
    expect(hook).toMatch(/repeated stop/);
    expect(hook).toMatch(/pending\s+journal/);
    expect(hook).toMatch(/missing\s+or\s+changed\s+legacy\s+decision\s+file/);
    expect(hook).toMatch(/exits 0/);
    expect(hook).toMatch(/every\s+other\s+problem\s+still\s+blocks/i);

    const log = read('docs/context/decision-log.md');
    const row = log.split('\n').find(line => line.startsWith('| 2026-11-28') && line.includes('repeated stop'));
    expect(row).toBeDefined();
    expect(row).toMatch(/false `done`/);
  });
});
