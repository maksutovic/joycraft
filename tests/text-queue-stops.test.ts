import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 2.0 queue stops (trial T-E1): an approved queue stopped for three reasons that were neither mandatory
// nor broken. These pin the text that removes each stop.
const payload = join(__dirname, '..', 'payload');
const flat = (file: string) => readFileSync(join(payload, file), 'utf8').replace(/\s+/g, ' ');

describe('an approved queue does not stop for local commits', () => {
  it('[AC:2.0-queue-commits] implement says the queue approval covers its local commits, and keeps the one-time push ask', () => {
    const text = flat('.agents/skills/joycraft-implement/SKILL.md');
    expect(text).toContain('Honor the queue\'s commit mode; the queue\'s approval covers these local commits: never ask.');
    expect(text).toContain('Unless `AGENTS.md` says otherwise, push (first push: ask once) after each green gate');
  });

  it('[AC:2.0-queue-commits] session end commits the queue\'s own files before the clean-tree rule, and still never commits the user\'s work', () => {
    const text = flat('.agents/skills/joycraft-session-end/SKILL.md');
    const own = text.indexOf('The approved queue\'s own files are not the user\'s: its approval covers their local commits, so commit them by file name, with no question.');
    expect(own).toBeGreaterThan(-1);
    expect(own).toBeLessThan(text.indexOf('fix nothing, commit nothing of the user\'s'));
    expect(text).toContain('Push and open a PR only with a yes from `## Rules` or the user, asked once before the first push and recorded there.');
  });

  it('[AC:2.0-queue-commits] the brief template records that the queue approval covers local commits, not a push', () => {
    expect(flat('.joycraft/templates/brief.md')).toContain('Approving the queue covers local commits of its own files on the feature branch; a push or PR still needs its one-time yes.');
  });
});

describe('a reviewer follow-up does not hold the queue', () => {
  it('[AC:2.0-deferred-follow-up] verify still holds only this spec on decision-needed; its text is unchanged so the reviewer benchmark record stays current', () => {
    const text = flat('.agents/skills/joycraft-verify/SKILL.md');
    expect(text).toContain('A case the spec does not decide is a `follow-up`: take the reading closest to the brief\'s intent, recorded as `assumption`.');
    expect(text).toContain('it holds this spec and its dependents, never the queue.');
  });

  it('[AC:2.0-deferred-follow-up] session end reports deferred follow-ups and asks nothing about them', () => {
    expect(flat('.agents/skills/joycraft-session-end/SKILL.md')).toContain('report its `deferred` entries as follow-ups for later, with no question.');
  });
});

describe('no localhost page in a headless run', () => {
  it('[AC:2.0-headless-pages] artifacts.md says never serve in a one-shot run, and names the file path or a published link', () => {
    const text = flat('.joycraft/references/artifacts.md');
    const step = text.slice(text.indexOf('4. **No person watching.**'), text.indexOf('## Decisions and view data'));
    expect(step).toContain('never `serve`: a localhost page dies with the session.');
    expect(step).toContain('Run `build --mode portable`, or publish where the host can, and give the file path or link.');
    expect(step).toContain('`serve` writes the file and prints its path.');
  });
});

describe('a coordinator waits for subagents that return before they finish', () => {
  // Group A trial F13: headless Antigravity dispatched the implementer, said "waiting for it to finish"
  // and ended the run, in 5 of 5 queue runs, so no spec was reviewed or committed.
  it('[AC:2.0-agy-wait] implement and the wave skill wait for each subagent reply and never end the turn with one running', () => {
    expect(flat('.agents/skills/joycraft-implement/SKILL.md')).toContain('Some hosts (Antigravity) return from a subagent call before it finishes: wait for its reply before the next step. Never end your turn while a dispatched spec is open.');
    expect(flat('.agents/skills/joycraft-wave/SKILL.md')).toContain('Subagent calls return at once: wait for each reply before the next step or turn end.');
  });
});
