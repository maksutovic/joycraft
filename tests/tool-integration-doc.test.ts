import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// rc11: docs/guides/tool-integration.md is the read interface for UI hosts. Its words must match the code.
const repo = join(__dirname, '..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8');
const doc = read('docs/guides/tool-integration.md');
const runtime = (file: string) => read(`payload/.joycraft/runtime/${file}`);
const arrayIn = (text: string, pattern: RegExp) => [...(pattern.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(match => match[1]);
const listed = (label: string) => [...(new RegExp(`^${label}: (.+)\\.$`, 'm').exec(doc)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map(match => match[1]);

describe('tool-integration.md matches the code', () => {
  it('[AC:rc11-interface-doc] spec statuses, decision states, queue name and schema versions', () => {
    const statuses = arrayIn(runtime('identity.mjs'), /const statuses = \[([^\]]+)\]/);
    expect(statuses.length).toBeGreaterThan(0);
    expect(listed('Spec statuses')).toEqual(statuses);
    const states = arrayIn(runtime('artifacts/decisions.mjs'), /const states = new Set\(\[([^\]]+)\]\)/);
    expect(states.length).toBe(5);
    expect(listed('Decision states')).toEqual(states);
    const queueName = /const queueName = '([^']+)'/.exec(runtime('status.mjs'))?.[1];
    expect(queueName).toBe('specs/.joycraft-spec-queue.json');
    expect(doc).toContain(`<paths.features>/<slug>/${queueName}`);
    expect(runtime('identity.mjs')).toContain("queue.schemaVersion === 1, 'Unsupported or missing queue schemaVersion'");
    expect(doc).toContain('Queue schema version: `1`.');
    expect(/const archivePath = \(root, folder\) => `\$\{workPaths\(root\)\.archive\}\/\$\{folder\}`/.test(runtime('archive.mjs'))).toBe(true);
    expect(read('src/install-v1.ts')).toMatch(/export const MANIFEST_PATH = '\.joycraft\/installation\.json'/);
    expect(read('README.md')).toContain('docs/guides/tool-integration.md');
  });
});
