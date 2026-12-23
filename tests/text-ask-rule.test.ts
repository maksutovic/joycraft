import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec: docs/archive/2026-11-29-panel-followups/feature/specs/01-ask-rule.md
const repo = join(__dirname, '..');
const payload = join(repo, 'payload');
const flat = (file: string) => readFileSync(join(payload, file), 'utf8').replace(/\s+/g, ' ');
const block = () => execFileSync(process.execPath, [join(payload, '.joycraft/runtime/entry-check.mjs'), 'block'], { encoding: 'utf8' });
const askLine = () => {
  const line = readFileSync(join(payload, '.joycraft/templates/recorded-job.md'), 'utf8').split('\n').find((item) => item.startsWith('- Ask a person'));
  expect(line, 'the opt-in job has an ask line').toBeDefined();
  return line!;
};

// The one wording of the chat exception. The entry skill already pins it (tests/text-restate.test.ts).
const EXCEPTION = 'Plain chat with no decision is only for one quick yes/no or an open question with no options.';
const OLD = 'answer or approve anything only through';
const PAGE_RULE = 'Every page that shows a person a document, a question or a decision comes from that engine: never write your own HTML page for one. Show every other document a person must read (a plan, spec set, report or review) as an engine page (`--doc`), never only as Markdown in chat, where the person works (see `.joycraft/references/artifacts.md#showing-a-page`), and say where it is.';

describe('the recorded-job ask rule matches the chat yes/no exception', () => {
  it('[AC:spec-1-1] the recorded ask line sends a choice to the decision artifact and keeps a quick yes/no in chat', () => {
    const line = askLine();
    expect(line).toContain("Ask a person to choose between options only through Joycraft's decision artifact");
    expect(line).toContain(EXCEPTION);
    expect(line).not.toContain(OLD);
    expect(line).toContain(PAGE_RULE);
    expect(block()).not.toMatch(/Ask a person|--doc/);
    expect(flat('.agents/skills/joycraft-entry/SKILL.md')).toContain(EXCEPTION);
    expect(flat('.agents/skills/joycraft-entry/SKILL.md')).toContain('documents with `--doc`');
    expect(flat('.joycraft/runtime/wiring.mjs')).not.toContain(OLD);
  });

  it('[AC:spec-1-2] the references and the entry skill keep no second wording of the exception', () => {
    for (const file of ['.joycraft/references/workflow.md', '.joycraft/references/setup.md', '.agents/skills/joycraft-entry/SKILL.md']) {
      const text = flat(file);
      const rest = text.split(EXCEPTION).join(' ');
      expect(rest, file).not.toMatch(/quick yes\/no/i);
      expect(rest, file).not.toMatch(/open question with no options/i);
    }
  });

  it('[AC:spec-1-3] the pin tests compare against the current block, and their old blocks hold the old line', () => {
    expect(askLine()).not.toContain(OLD);
    for (const file of ['tests/install-v1.test.ts', 'tests/runtime-trust-sentence.test.ts']) {
      const text = readFileSync(join(repo, file), 'utf8');
      expect(text, file).toContain(OLD);
      expect(text, file).toMatch(/run\('block'\)|currentBlock\(\)/);
    }
  });
});
