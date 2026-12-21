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
  it('[AC:2.0-deferred-follow-up] verify files a risk outside the spec, or one the request answers, as a follow-up, not decision-needed', () => {
    const text = flat('.agents/skills/joycraft-verify/SKILL.md');
    expect(text).toContain('A case the spec does not decide, a risk outside the spec, or one whose recommended answer keeps the user\'s request is a `follow-up`');
    expect(text).toContain('`decision-needed` is only for two readings that give opposite verdicts on a stated criterion, or a guess that cannot be undone');
  });

  it('[AC:2.0-deferred-follow-up] session end reports deferred follow-ups and asks nothing about them', () => {
    expect(flat('.agents/skills/joycraft-session-end/SKILL.md')).toContain('report its `deferred` entries as follow-ups for later, with no question.');
  });
});
