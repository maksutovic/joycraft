import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const payload = join(__dirname, '..', 'payload', '.joycraft');
const runtime = join(payload, 'runtime', 'config.mjs');
const template = join(payload, 'templates', 'joycraft.yaml');
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(yaml?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-config-tests-')));
  dirs.push(root);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  if (yaml !== undefined) put(join(root, 'joycraft.yaml'), yaml);
  return root;
}
const run = (root: string) => spawnSync(process.execPath, [runtime, '--root', root], { encoding: 'utf8' });

describe('joycraft.yaml tests section', () => {
  it('[AC:spec-2-1] reads focused, gate and gateRuns from the tests section', () => {
    // The YAML subset has no flow maps, so the spec's `tests: { ... }` is written as a block.
    const root = fixture('tests:\n  focused: "pnpm test {files}"\n  gate: "pnpm verify"\n  gateRuns: wave\n');
    const result = run(root);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).tests).toEqual({ focused: 'pnpm test {files}', gate: 'pnpm verify', gateRuns: 'wave' });
  });

  it('[AC:spec-2-2] a project with no joycraft.yaml reads the default tests settings', () => {
    const result = run(fixture());
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).tests).toEqual({ gateRuns: 'spec' });
  });

  it('[AC:spec-2-3] an unknown key, an empty command or a bad gateRuns names its tests setting and stops', () => {
    for (const [yaml, key] of [['tests:\n  slow: pnpm slow\n', 'tests.slow'], ['tests:\n  gate: ""\n', 'tests.gate'], ['tests:\n  gateRuns: daily\n', 'tests.gateRuns']]) {
      const result = run(fixture(yaml));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(key);
    }
  });

  it('[AC:spec-2-4] the template parses to the defaults and documents the four keys, commented out', async () => {
    const { parseYaml, readConfig, defaults } = await import(runtime);
    const body = readFileSync(template, 'utf8');
    expect(parseYaml(body).tests).toBeUndefined();
    const root = fixture(body);
    const { source, ...config } = readConfig(root);
    expect(source).toBe('joycraft.yaml');
    expect(config).toEqual(JSON.parse(JSON.stringify(defaults)));
    expect(body).toContain('# tests:');
    for (const key of ['focused', 'gate', 'full', 'gateRuns']) expect(body).toMatch(new RegExp(`^#\\s+${key}:`, 'm'));
    expect(body.slice(body.indexOf('# tests:'))).not.toMatch(/\d+\s*(s|seconds|cores)\b/);
  });

  it('[AC:spec-29-5] a docs root that is the project root or a hidden folder exits 1 naming the docs root and the three paths', () => {
    for (const [features, archive, context] of [['work', 'old', 'notes'], ['.docs/features', '.docs/archive', '.docs/context']]) {
      const result = run(fixture(`paths:\n  features: ${features}\n  archive: ${archive}\n  context: ${context}\n`));
      expect(result.status, features).toBe(1);
      expect(result.stderr).toContain('docs root');
      for (const folder of [features, archive, context]) expect(result.stderr).toContain(folder);
    }
    const defaults = run(fixture());
    expect(defaults.status, defaults.stderr).toBe(0);
    expect(JSON.parse(defaults.stdout).paths).toEqual({ features: 'joycraft/features', archive: 'joycraft/archive', context: 'joycraft/context', readOnly: [] });
  });
});

describe('joycraft.yaml review section', () => {
  it('returns default review config when omitted and parses custom valid review settings', () => {
    const defRes = run(fixture());
    expect(defRes.status).toBe(0);
    expect(JSON.parse(defRes.stdout).review).toEqual({ model: 'auto', escalateTo: 'inherit', highRiskPaths: [], rounds: 3 });

    const customYaml = [
      'review:',
      '  model: pro',
      '  escalateTo: pro',
      '  highRiskPaths:',
      '    - "src/payments/**"',
      '  rounds: 10',
    ].join('\n');
    const customRes = run(fixture(customYaml));
    expect(customRes.status, customRes.stderr).toBe(0);
    expect(JSON.parse(customRes.stdout).review).toEqual({
      model: 'pro',
      escalateTo: 'pro',
      highRiskPaths: ['src/payments/**'],
      rounds: 10,
    });
  });

  it('rejects invalid review.model, review.escalateTo, bad highRiskPaths globs, and unknown review keys', () => {
    const cases: [string, string][] = [
      ['review:\n  model: bogus\n', 'review.model'],
      ['review:\n  escalateTo: flash\n', 'review.escalateTo'],
      ['review:\n  highRiskPaths:\n    - "src/[bad]/**"\n', 'review.highRiskPaths item 1'],
      ['review:\n  foo: bar\n', 'review.foo'],
      ['review:\n  rounds: 0\n', 'review.rounds'],
      ['review:\n  rounds: many\n', 'review.rounds'],
    ];
    for (const [yaml, needle] of cases) {
      const res = run(fixture(yaml));
      expect(res.status, yaml).toBe(1);
      expect(res.stderr).toContain(needle);
    }
  });

  it('template comments out the review section cleanly and parses to defaults', async () => {
    const { parseYaml, readConfig, defaults } = await import(runtime);
    const body = readFileSync(template, 'utf8');
    expect(parseYaml(body).review).toBeUndefined();
    const root = fixture(body);
    const { source, ...config } = readConfig(root);
    expect(source).toBe('joycraft.yaml');
    expect(config).toEqual(JSON.parse(JSON.stringify(defaults)));
    expect(body).toContain('# review:');
    for (const key of ['model', 'escalateTo', 'highRiskPaths', 'rounds']) expect(body).toMatch(new RegExp(`^#\\s+${key}:`, 'm'));
  });
});
