import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'review-tools.mjs');
const reviewTools = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function webApp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-review-tools-')));
  dirs.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'web', scripts: { dev: 'vite' } }));
  return root;
}

// sl1-05: an agent records the pick, so the row says "recorded choice", never that the user chose it.
describe('review-tools record (sl1-05)', () => {
  it('[AC:sl1-05-review-tools] a recorded pick says "recorded choice", never "chosen by the user"', () => {
    const root = webApp();
    const result = reviewTools(root, 'record', '--root', root, '--choose', '.=shotter', '--command', '.=node shot.mjs');
    expect(result.status, result.stderr).toBe(0);
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('shotter: recorded choice');
    expect(agents).not.toContain('chosen by the user');
    expect(readFileSync(script, 'utf8')).not.toContain('chosen by the user');
  });

  it('[AC:sl1-05-review-tools] record --help prints the usage and exits 0', () => {
    const root = webApp();
    for (const args of [['record', '--help'], ['--help'], ['record', '--root', root, '-h']]) {
      const result = reviewTools(root, ...args);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Usage: review-tools.mjs plan|install|record');
      expect(result.stdout).toContain('--choose <package>=<tool>');
    }
  });
});

// 2.0 B4: record writes only inside Joycraft's own range: its `## Review loop` heading through its marker line, both outside code.
describe('review-tools record keeps owner text (2.0 B4)', () => {
  const library = () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-review-tools-lib-')));
    dirs.push(root);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'tally', scripts: { test: 'node --test' } }));
    return root;
  };
  const record = (root: string) => reviewTools(root, 'record', '--root', root);

  for (const fence of ['~~~', '```']) {
    it(`[AC:2.0-review-range] a ${fence} fenced example and an H1 owner section survive two records byte for byte`, () => {
      const root = library();
      const owner = `# Pantry\n\n## Examples\n\n${fence}md\n## Review loop\nPair with an engineer.\n${fence}\n\n# Owner rules\nDo not publish draft stock.\n`;
      writeFileSync(join(root, 'AGENTS.md'), owner);
      const first = record(root);
      expect(first.status, first.stderr).toBe(0);
      const once = readFileSync(join(root, 'AGENTS.md'), 'utf8');
      expect(once.startsWith(owner)).toBe(true);
      expect(once.slice(owner.length)).toMatch(/^\n## Review loop\n[\s\S]*<!-- joycraft:review-loop v2 \{.*\} -->\n$/);
      const second = record(root);
      expect(second.status, second.stderr).toBe(0);
      expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(once);
    });
  }

  it('[AC:2.0-review-range] owner text after the marker stays, and a CRLF file keeps its line ends', () => {
    const root = library();
    writeFileSync(join(root, 'AGENTS.md'), '# Pantry\n');
    expect(record(root).status).toBe(0);
    const generated = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    const withNotes = `${generated}Our own review note.\n\n# Owner rules\nKeep it.\n`;
    writeFileSync(join(root, 'AGENTS.md'), withNotes);
    expect(record(root).status).toBe(0);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(withNotes);
    const crlf = withNotes.replace(/\n/g, '\r\n');
    writeFileSync(join(root, 'AGENTS.md'), crlf);
    expect(record(root).status).toBe(0);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(crlf);
  });

  it('[AC:2.0-review-range] a hand-written or duplicated Review loop section is refused and left unchanged', () => {
    const root = library();
    const handWritten = '# Pantry\n\n## Review loop\n\nPair with an engineer.\n\n## Rules\n\n- Keep it.\n';
    writeFileSync(join(root, 'AGENTS.md'), handWritten);
    const refused = record(root);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('Joycraft did not record');
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(handWritten);

    writeFileSync(join(root, 'AGENTS.md'), '# Pantry\n');
    expect(record(root).status).toBe(0);
    const generated = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    const twice = `${generated}\n${generated.slice(generated.indexOf('## Review loop'))}`;
    writeFileSync(join(root, 'AGENTS.md'), twice);
    const ambiguous = record(root);
    expect(ambiguous.status).toBe(1);
    expect(ambiguous.stderr).toContain('more than one');
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(twice);
  });

  it('[AC:2.0-review-range] a library row says n/a for the start command, never "not established"', () => {
    const root = library();
    writeFileSync(join(root, 'AGENTS.md'), '# Pantry\n');
    expect(record(root).status).toBe(0);
    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    expect(text).toContain('| n/a (no app to start) |');
    expect(text).not.toMatch(/not established/i);
  });
});
