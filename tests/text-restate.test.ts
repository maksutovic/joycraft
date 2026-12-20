import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec: docs/archive/2026-11-28-runtime-fixes-restate/feature/specs/08-restate.md
const payload = join(__dirname, '..', 'payload');
const raw = (file: string) => readFileSync(join(payload, file), 'utf8');
const flat = (file: string) => raw(file).replace(/\s+/g, ' ');
const ENTRY = '.agents/skills/joycraft-entry/SKILL.md';

/** The entry paragraph that holds the restate rule, whitespace flattened. */
const restate = () => {
  const paragraph = raw(ENTRY).split('\n\n').find((part) => part.includes('context dump'));
  expect(paragraph, 'entry skill has a restate paragraph').toBeDefined();
  return paragraph!.replace(/\s+/g, ' ');
};

describe('entry restates a long context dump before the brief', () => {
  it('[AC:spec-8-1] a long context dump is restated in chat, confirmed, then briefed', () => {
    const text = restate();
    expect(text).toMatch(/long context dump/);
    expect(text).toMatch(/before you write the brief/);
    for (const part of ["the user's goals", 'the constraints', 'what you assumed', 'open questions']) expect(text).toContain(part);
    expect(text).toMatch(/Ask if it is correct\./);
    expect(text).toMatch(/Write the brief only after the user confirms or corrects it/);
  });

  it('[AC:spec-8-1] the restate paragraph sits after the context-map paragraph and before the goals paragraph', () => {
    const entry = raw(ENTRY);
    const at = entry.indexOf('long context dump');
    expect(entry.indexOf("Read the project's boundaries and context map")).toBeLessThan(at);
    expect(at).toBeLessThan(entry.indexOf("Keep the user's goals together"));
  });

  it('[AC:spec-8-2] a short request with nothing assumed skips the restatement', () => {
    expect(restate()).toContain('A short request with nothing assumed skips it.');
  });

  it('[AC:spec-8-3] the confirmed restatement and corrections go into the brief context section', () => {
    expect(restate()).toMatch(/confirmed restatement, with each correction in the user's words, in the brief's context section/);
    const template = raw('.joycraft/templates/brief.md');
    const context = template.slice(template.indexOf('## Context and authorization'), template.indexOf('## Goals')).replace(/\s+/g, ' ');
    expect(context).toMatch(/confirmed restatement/);
  });

  it('[AC:spec-8-4] the restatement is one plain chat turn, not a brief decision or a page', () => {
    expect(restate()).toContain('This is one plain chat turn, not a brief decision or a page.');
    expect(flat(ENTRY)).toContain('Plain chat with no decision is only for one quick yes/no or an open question with no options.');
  });

  it('[AC:spec-8-4] only a choice between options becomes a brief decision; an optioned question still goes through the questions command', () => {
    expect(flat(ENTRY)).toContain('When the user must choose between options, record each choice as a brief decision.');
    expect(restate()).toMatch(/question with options still goes through the questions command/);
  });

  it('[AC:spec-8-2] an assumption that changes scope also triggers the restatement; doubt restates', () => {
    expect(restate()).toMatch(/or you assumed something that changes scope/);
    expect(restate()).toMatch(/when in doubt, restate/i);
  });

  it('[AC:spec-8-5] only recorded work needs a verbatim request', () => {
    const block = spawnSync(process.execPath, [join(payload, '.joycraft/runtime/entry-check.mjs'), 'block'], { encoding: 'utf8' }).stdout;
    const record = raw('.joycraft/templates/recorded-job.md');
    expect(block).not.toMatch(/word for word|Done when/);
    expect(record).toContain("the user's request word for word, then a \"Done when\" list with one group per goal.");
    expect(record).toContain('every open choice has a safe default (`Assumed:` line, never ask)');
    expect(block).not.toMatch(/own words|restate/i);
    expect(raw('.joycraft/runtime/wiring.mjs')).not.toMatch(/own words|restate/i);
  });
});
