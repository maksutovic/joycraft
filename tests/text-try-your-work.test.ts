import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// docs/archive/try-your-work/brief.md: the user can try the work, and each goal says what it is for.
const flat = (file: string) => readFileSync(join(__dirname, '..', 'payload', file), 'utf8').replace(/\s+/g, ' ');

describe('work that the user can try', () => {
  it('session end gives the fresh agent the user\'s examples and their way to start it, examples first', () => {
    const text = flat('.agents/skills/joycraft-session-end/SKILL.md');
    expect(text).toContain("give one fresh agent only the user's goals, every example they gave, word for word (chat, briefs, notes), and the way they will start it.");
    expect(text).toContain('it tries their examples first, then each main journey as that person');
    expect(text).toContain('The final message starts with the result, how to open it and what it cannot do yet, then:');
  });

  it('the brief template has the purpose first and a place for the user\'s examples', () => {
    const text = flat('.joycraft/templates/brief.md');
    expect(text).toContain('## Goals - Open each goal with what the person can do or decide once it works. Mark your own guess `Assumed:`.');
    expect(text).toContain("## The user's examples Copy each real case they gave, word for word. Make these work before any optional extra.");
  });

  it('the entry skill opens the question message with the agent\'s guess at the purpose', () => {
    expect(flat('.agents/skills/joycraft-entry/SKILL.md')).toContain('for the whole feature. Open it with what you think the result is for (mark it `Assumed:`), and any better way to get there.');
  });

  it('a spec\'s tools name devices and data, also ones the project lacks', () => {
    expect(flat('.agents/skills/joycraft-decompose/SKILL.md')).toContain('Set `tools` on each spec: the CLIs, MCP servers, devices, data and variables it cannot work without, also ones the project lacks,');
  });
});
