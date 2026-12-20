import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 2.0 (F-11): a request for the workflow is not permission to push to a shared remote or open a PR.
const payload = join(__dirname, '..', 'payload');
const flat = (file: string) => readFileSync(join(payload, file), 'utf8').replace(/\s+/g, ' ');

describe('first push consent', () => {
  it('[AC:2.0-push-consent] implement asks once before the first push or PR unless the project rules answer it, and records the answer', () => {
    const text = flat('.agents/skills/joycraft-implement/SKILL.md');
    expect(text).toContain('Unless `AGENTS.md` says otherwise, push (first push: ask once) after each green gate');
    const delivery = flat('.joycraft/references/delivery.md');
    expect(delivery).toContain("Before a project's first push or PR, ask the user once, unless `AGENTS.md` `## Rules` already answers it, and record the answer there in their words (`Push and open PRs: yes` or `no`).");
  });

  it('[AC:2.0-push-consent] session end pushes and opens the PR only with that yes, and keeps the work local on a no', () => {
    const text = flat('.agents/skills/joycraft-session-end/SKILL.md');
    const push = text.slice(text.indexOf('## One push'));
    expect(push).toContain('Push and open a PR only with a yes from `## Rules` or the user, asked once before the first push and recorded there.');
    expect(push).toContain('With no remote, make the same commits, skip the push and say the work is local; do the same on a no.');
    expect(push.indexOf('only with a yes')).toBeLessThan(push.indexOf('make one push'));
  });
});
