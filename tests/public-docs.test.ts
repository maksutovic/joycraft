import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');

const read = (rel: string) => readFileSync(join(repoRoot, rel), 'utf-8');

/**
 * Collect relative (intra-repo) markdown link targets from a doc.
 * Skips external URLs, mailto:, and pure in-page anchors.
 */
function relativeLinks(markdown: string): string[] {
  const targets: string[] = [];
  const linkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(markdown)) !== null) {
    const target = m[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    targets.push(target);
  }
  return targets;
}

describe('README.md — 1.0 prompt-first structure', () => {
  const readme = read('README.md');
  const firstScreen = readme.split('\n').slice(0, 45).join('\n');

  it('opens with a paste-into-your-agent install prompt that plans first', () => {
    expect(firstScreen).toMatch(/##\s+Install: paste this into your coding agent/);
    // The plan is for the hosts the user picked, so the agent asks for them first.
    expect(firstScreen).toContain('npx joycraft@latest init . --harness <agents> --plan --json');
    expect(firstScreen.indexOf('--plan --json')).toBeLessThan(firstScreen.indexOf('--yes'));
  });

  it('has an upgrading-from-0.7 box near the top', () => {
    expect(firstScreen).toMatch(/\*\*Upgrading from 0\.7\?\*\*/);
    expect(firstScreen).toContain('docs/migrating-from-0.7.md');
    expect(firstScreen).toContain('docs/prompts.md#stay-on-07');
    expect(read('docs/prompts.md')).toContain('npx joycraft@0.7.17 update');
  });

  it('says what Joycraft is and lists every host with its evidence', () => {
    expect(readme).toMatch(/##\s+What Joycraft is/);
    for (const host of ['Claude Code', 'Codex', 'Pi', 'Oh My Pi', 'GitHub Copilot CLI', 'OpenCode', 'Antigravity']) expect(readme).toContain(`| ${host} |`);
  });

  it('names no Jev, no prototype and no absolute path', () => {
    for (const doc of ['README.md', 'docs/install.md', 'docs/migrating-from-0.7.md', 'docs/prompts.md']) {
      expect(read(doc), doc).not.toMatch(/jev|prototype|\/Users\//i);
    }
  });

  it('links SECURITY.md', () => {
    expect(readme).toContain('SECURITY.md');
  });
});

describe('1.0 guides', () => {
  it('every prompt plans before it applies and asks for no keys, commits or publishing', () => {
    const prompts = read('docs/prompts.md');
    for (const block of prompts.split('```text').slice(1).map((part) => part.split('```')[0])) {
      expect(block).toMatch(/Do not (commit|post)/);
      expect(block).toMatch(/API keys/);
    }
    expect(prompts.indexOf('--plan --json')).toBeGreaterThan(-1);
    expect(prompts.indexOf('--plan --json')).toBeLessThan(prompts.indexOf('--yes'));
  });

  it("the migration guide's kept list matches the migration code", async () => {
    const { KEPT } = await import('../src/legacy-07.js');
    const guide = read('docs/migrating-from-0.7.md');
    for (const path of KEPT) expect(guide).toContain(path.replace(/\/$/, '/'));
  });
});

describe('1.0 release notes', () => {
  // [AC:release-fields] version, joycraft.release and the summary move together.
  it('[AC:release-fields] [AC:spec-9-1] [AC:spec-8-1] [AC:spec-6-1] [AC:spec-3-1] [AC:spec-4-1] [AC:spec-7-1] the published summary belongs to this version and is one short line', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.joycraft.release).toBe(pkg.version);
    expect(pkg.joycraft.summary.length).toBeLessThanOrEqual(300);
    expect(pkg.joycraft.summary).not.toMatch(/\n/);
  });

  it('[AC:release-fields] [AC:spec-9-1] [AC:spec-8-1] [AC:spec-6-1] [AC:spec-3-1] [AC:spec-4-1] [AC:spec-7-1] [AC:spec-7-2] the release descriptor, changelog entry and payload tag agree', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(JSON.parse(read('src/joycraft-release.json')).releaseVersion).toBe(pkg.version);
    const changelog = read('CHANGELOG.md');
    const start = changelog.indexOf(`\n## ${pkg.joycraft.release} — `);
    expect(start, `CHANGELOG.md has no ${pkg.joycraft.release} entry`).toBeGreaterThan(-1);
    const entry = changelog.slice(start, changelog.indexOf('\n## ', start + 1));
    // Releases before payload/ became the source name the prototype tag they vendored.
    const tag = JSON.parse(read('payload/PIN')).tag;
    if (tag.startsWith('field-')) expect(entry).toContain(`Payload: joycraft-prototype \`${tag}\`.`);
    expect(read('docs/context/decision-log.md')).toMatch(/revisits Fable-native harness D4/);
  });

  it('the changelog has a Breaking section and the feedback channel exists', () => {
    expect(read('CHANGELOG.md')).toMatch(/### Breaking/);
    expect(read('.github/ISSUE_TEMPLATE/1-0-feedback.yml')).toMatch(/^name: 1\.0 feedback$/m);
    expect(read('docs/announcements/1.0.md')).toContain('1-0-feedback.yml');
  });
});

describe('SECURITY.md', () => {
  it('exists at the repo root', () => {
    expect(existsSync(join(repoRoot, 'SECURITY.md'))).toBe(true);
  });

  it('states the execution model, how the agent is kept in bounds, and reporting', () => {
    const security = read('SECURITY.md');
    expect(security).toMatch(/##\s+What Joycraft executes/i);
    expect(security).toMatch(/##\s+How Joycraft keeps the agent in bounds/i);
    expect(security).toMatch(/##\s+Reporting a vulnerability/i);
  });

  it('names only skills that ship', () => {
    const shipped = new Set(readdirSync(join(repoRoot, 'payload/.agents/skills')));
    const named = [...read('SECURITY.md').matchAll(/(?<![.\w-])\/?(joycraft-[a-z0-9-]+)/g)].map((match) => match[1]);
    expect(named.filter((name) => !shipped.has(name))).toEqual([]);
  });

  it('links to Claude Code documentation at the stable docs root', () => {
    const security = read('SECURITY.md');
    expect(security).toMatch(/https:\/\/(code\.claude\.com\/docs|docs\.claude\.com\/en\/docs\/claude-code)/);
  });

  it('stays thin', () => {
    const security = read('SECURITY.md');
    expect(security.split('\n').length).toBeLessThan(120);
  });
});

describe('intra-repo links resolve', () => {
  for (const doc of ['README.md', 'SECURITY.md']) {
    it(`${doc} relative links all point at files that exist`, () => {
      const source = read(doc);
      const broken = relativeLinks(source).filter((target) => {
        const [path] = target.split('#');
        if (!path) return false; // pure anchor handled by the regex filter
        return !existsSync(resolve(repoRoot, path));
      });
      expect(broken).toEqual([]);
    });
  }

  it('every guide and reference page links to files that exist', () => {
    const guides = ['docs/guides', 'docs/reference'].flatMap((folder) => readdirSync(join(repoRoot, folder))
      .filter((name) => name.endsWith('.md')).map((name) => `${folder}/${name}`));
    expect(guides.length).toBeGreaterThan(0);
    const broken: string[] = [];
    for (const guide of guides) {
      for (const target of relativeLinks(read(guide))) {
        const [path] = target.split('#');
        if (!path) continue;
        if (!existsSync(resolve(dirname(join(repoRoot, guide)), path))) {
          broken.push(`${guide} -> ${target}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

it('[AC:major] keeps the native workflow release opt-in across major updates', () => {
  const pkg = JSON.parse(read('package.json'));
  const descriptor = JSON.parse(read('src/joycraft-release.json'));
  expect(Number(pkg.version.split('.')[0])).toBeGreaterThanOrEqual(2);
  expect(pkg.joycraft.release).toBe(pkg.version);
  expect(descriptor.releaseVersion).toBe(pkg.version);
  expect(descriptor.manifestSchemas).toContain(1);
  if (pkg.version === '2.0.0') expect([pkg.joycraft.autoSafeEligible, descriptor.autoSafeEligible]).toEqual([false, false]);
  expect(read('CHANGELOG.md')).toContain('## 2.0.0 — ');
  expect(read('payload/.joycraft/references/update.md')).toContain('Only 0.7');
});
