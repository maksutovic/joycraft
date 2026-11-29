import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { textSha256 } from '../scripts/trial/reviewer-bench.mjs';

const root = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const sweep = read('docs/research/2026-11-29-reviewer-effort-sweep.md');
const agent = read('payload/.claude/agents/joycraft-reviewer.md');
const frontmatter = agent.slice(0, agent.indexOf('\n---', 3));

describe('reviewer effort (spec 6)', () => {
  it('[AC:spec-6-1] the sweep record has its rule before its results, and each level\'s counts, cost and time', () => {
    const rule = sweep.indexOf('## Rule, written before the first run');
    const results = sweep.indexOf('## Results');
    expect(rule).toBeGreaterThan(-1);
    expect(results).toBeGreaterThan(rule);
    expect(sweep).not.toContain('(filled in after the runs)');
    const table = sweep.slice(results, sweep.indexOf('## Pick'));
    const header = table.split('\n').find(line => line.startsWith('| Group'));
    expect(header).toMatch(/\| low \| medium \| high \|/);
    for (const row of ['R6 defects found', 'False blocking control findings', 'Vacuous test found', 'Cost', 'Median time per review']) {
      const line = table.split('\n').find(item => item.startsWith(`| ${row}`));
      expect(line, row).toBeDefined();
      expect(line!.split('|').filter(cell => cell.trim()).length, row).toBe(4);
    }
    expect(table.match(/\$\d+\.\d\d/g)).toHaveLength(3);
  });

  it('[AC:spec-6-2] the reviewer agent states the effort the record picked, under the key the record names', () => {
    const pick = sweep.slice(sweep.indexOf('## Pick'));
    const picked = pick.match(/^## Pick\n\n(Low|Medium|High)\./)?.[1]?.toLowerCase();
    expect(picked).toBe('medium');
    expect(pick).toContain('The key is `effort`');
    expect(pick).toContain('https://code.claude.com/docs/en/sub-agents');
    expect(frontmatter).toMatch(new RegExp(`^effort: ${picked}$`, 'm'));
    expect(frontmatter.match(/^effort:/gm)).toHaveLength(1);
  });

  it('[AC:spec-6-3] the benchmark record is a two-arm run of this tree\'s reviewer text', () => {
    const file = join(root, 'scripts/trial/reviewer-bench.json');
    expect(existsSync(file)).toBe(true);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    expect(record.textSha256).toBe(textSha256(root));
    expect(record.baselineSha256).toEqual(expect.any(String));
    expect(record.baselineSha256).not.toBe(record.textSha256);
    expect(record.r6.baseline).toHaveLength(record.reps);
  });
});
