import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareAutomaticRelease } from '../scripts/automatic-release.mjs';

describe('automatic release metadata', () => {
  it('advances beyond all published versions even when main still has an older version', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'auto-release-'));
    try {
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'joycraft', version: '0.7.13' }));
      const result = await prepareAutomaticRelease({ cwd, registryLookup: async () => ({ version: '0.7.13', versions: ['0.7.13', '0.7.14'], distTags: { candidate: '0.7.14' } }) });
      expect(result.version).toBe('0.7.15');
      expect(JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).version).toBe('0.7.15');
      expect(JSON.parse(readFileSync(join(cwd, 'src/joycraft-release.json'), 'utf8')).releaseVersion).toBe('0.7.15');
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  it('promotes an Unreleased changelog entry into joycraft.release, joycraft.summary, and CHANGELOG.md on auto-bump', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'auto-release-'));
    try {
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({
        name: 'joycraft',
        version: '1.13.1',
        joycraft: { release: '1.13.1', summary: 'Old 1.13.1 summary.', autoSafeEligible: false },
      }));
      writeFileSync(join(cwd, 'CHANGELOG.md'), [
        '# Changelog',
        '',
        '---',
        '',
        '## Unreleased — Antigravity host support',
        '',
        'Joycraft now registers antigravity as a first-class host. No existing host installs change.',
        '',
        '---',
        '',
        '## 1.13.1 — Previous',
        '',
      ].join('\n'));
      const result = await prepareAutomaticRelease({ cwd, registryLookup: async () => ({ version: '1.13.1', versions: ['1.13.1'], distTags: {} }) });
      expect(result.version).toBe('1.13.2');
      const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
      expect(pkg.version).toBe('1.13.2');
      expect(pkg.joycraft.release).toBe('1.13.2');
      expect(pkg.joycraft.summary).toBe('Antigravity host support: Joycraft now registers antigravity as a first-class host.');
      expect(pkg.joycraft.summary.length).toBeLessThanOrEqual(300);
      expect(pkg.joycraft.summary).not.toMatch(/\n/);
      const changelog = readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8');
      expect(changelog).toContain('\n## 1.13.2 — Antigravity host support\n');
      expect(changelog).not.toContain('## Unreleased — ');
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  it('synthesizes a maintenance changelog entry when auto-bumping without an Unreleased section', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'auto-release-'));
    try {
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({
        name: 'joycraft',
        version: '1.13.1',
        joycraft: { release: '1.13.1', summary: 'Old summary.', autoSafeEligible: false },
      }));
      writeFileSync(join(cwd, 'CHANGELOG.md'), '# Changelog\n\n---\n\n## 1.13.1 — Previous\n\nNotes.\n');
      const result = await prepareAutomaticRelease({ cwd, registryLookup: async () => ({ version: '1.13.1', versions: ['1.13.1'], distTags: {} }) });
      expect(result.version).toBe('1.13.2');
      const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
      expect(pkg.joycraft.release).toBe('1.13.2');
      expect(pkg.joycraft.summary).toContain('Maintenance release');
      expect(readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8')).toContain('\n## 1.13.2 — Maintenance release\n');
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  it('preserves authored release notes when the commit already bumped version and joycraft.release', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'auto-release-'));
    try {
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({
        name: 'joycraft',
        version: '1.14.0',
        joycraft: { release: '1.14.0', summary: 'Hand-written 1.14.0 summary.', autoSafeEligible: false },
      }));
      const originalChangelog = '# Changelog\n\n---\n\n## 1.14.0 — Big feature\n\nDetails.\n';
      writeFileSync(join(cwd, 'CHANGELOG.md'), originalChangelog);
      const result = await prepareAutomaticRelease({ cwd, registryLookup: async () => ({ version: '1.13.1', versions: ['1.13.1'], distTags: {} }) });
      expect(result.version).toBe('1.14.0');
      const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
      expect(pkg.joycraft.release).toBe('1.14.0');
      expect(pkg.joycraft.summary).toBe('Hand-written 1.14.0 summary.');
      expect(readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8')).toBe(originalChangelog);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  it('refuses to prepare a guessed version when the registry is unavailable', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'auto-release-'));
    try {
      const original = JSON.stringify({ name: 'joycraft', version: '0.7.13' });
      writeFileSync(join(cwd, 'package.json'), original);
      await expect(prepareAutomaticRelease({ cwd, registryLookup: async () => { throw new Error('registry unavailable'); } })).rejects.toThrow('registry unavailable');
      expect(readFileSync(join(cwd, 'package.json'), 'utf8')).toBe(original);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});
