import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { applyInstall, planInstall } from '../src/install-v1.js';
import { modelRefusal } from '../payload/.joycraft/runtime/proof.mjs';

const folders: string[] = [];
afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 4 }); });
const feature = 'docs/features/pages';
const queue = feature + '/specs/.joycraft-spec-queue.json';
const file = feature + '/specs/01-count.md';
const report = feature + '/specs/review-1.report.json';
const args = ['--queue', queue, '--spec', '1'];
const statement = '∀ n limit : Nat, pageCount n limit = min n limit';
const model = `def pageCount (n limit : Nat) := min limit n
theorem countFits : ${statement} := by
  intro n limit
  exact Nat.min_comm _ _
`;
const real = 'export const count = (n, limit) => Math.min(n, limit);\n';
const check = `import {count} from './page.mjs';
import assert from 'node:assert/strict';
assert.equal(count(3, 9), 3);
assert.equal(count(7, 2), 2);
console.log('joycraft-count: {"id":"page","executions":2}');
`;
const lean = spawnSync('lean', ['--version'], { encoding: 'utf8' }).stdout?.includes('version 4.');

// CI installs Lean, so the real proof tests cannot silently skip there.
it.runIf(process.env.JOYCRAFT_REQUIRE_LEAN === '1')('Lean 4 is on PATH where the workflow requires it', () => {
  expect(lean).toBe(true);
});

function setup(proofStatement = statement) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-proof-')));
  folders.push(root);
  const git = (...argv: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...argv], { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  applyInstall(planInstall(root, ['codex']));
  const put = (name: string, body: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  };
  const read = (name: string) => readFileSync(join(root, name), 'utf8');
  put('.gitignore', '.joycraft/local/\n');
  put(feature + '/brief.md', '# Pages\n');
  put(file, '---\nid: 1\nstatus: in-review\n---\n# Count\n\n## acceptance\n\n- Correct result. Check: count.test.mjs\n');
  put('Page.lean', model);
  put('count.test.mjs', check);
  put('page.mjs', real);
  const proof = { file: 'Page.lean', theorem: 'countFits', statement: proofStatement, implementation: 'page.mjs', bridge: ['node', 'count.test.mjs'] };
  const criteria = [{ id: 'page', proof, requiredKinds: ['structural', 'runtime'], requirement: { path: file, anchor: 'acceptance' } }];
  const inputs = [[file, 'requirement'], [feature + '/brief.md', 'requirement'], ['Page.lean', 'fixture'], ['page.mjs', 'code'], ['count.test.mjs', 'check']].map(([path, kind]) => ({ path, kind }));
  const save = () => put(queue, JSON.stringify({ schemaVersion: 1, feature: 'pages', specs: [{ id: 1, file: '01-count.md', mode: 'batch', status: 'in-review', depends_on: [], verification: { inputs, criteria } }] }));
  save();
  git('add', '.'); git('commit', '-qm', 'setup');
  const run = (tool: string, argv: string[], env = process.env) =>
    spawnSync(process.execPath, ['.joycraft/runtime/' + tool + '.mjs', ...argv], { cwd: root, encoding: 'utf8', timeout: 30000, env });
  let n = 0;
  const prove = (env = process.env, subdir = '/reviews/receipts/') => run('proof', ['run', ...args, '--criterion', 'page', '--receipt', feature + subdir + 'try-' + ++n], env);
  const subject = () => run('completion', ['snapshot', ...args, '--out', '.joycraft/local/subject-' + ++n + '.json']);
  const accept = () => run('completion', ['finalize-review', ...args, '--report', report]);
  return { root, put, read, save, proof, run, prove, subject, accept };
}

it('[AC:select] gives both roles the proof command only on selected criteria', () => {
  const { root, run, proof, save, subject } = setup();
  for (const role of ['implementer', 'reviewer']) {
    const out = run('dispatch-start', ['--worker-root', root, '--expected-manifest', join(root, '.joycraft/installation.json'),
      ...args, '--role', role, '--implementer-session', 'builder', '--out', '.joycraft/local/packets/' + role + '.json',
      '--capabilities', 'filesystem:read,filesystem:write-report,agent:separate-context', '--native-session', role === 'reviewer' ? 'peer' : 'builder']);
    expect(out.status, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout).commands.proofs[0]).toContain('proof.mjs run --queue');
  }
  for (const invalid of [{ file: '../Page.lean' }, { file: 'other.lean' }, { theorem: 'bad\nname' }, { statement: 'True\n#eval 1' }, { implementation: 'count.test.mjs' }, { bridge: ['node', 'unknown'] }]) {
    const original = { ...proof };
    Object.assign(proof, invalid); save();
    expect(subject().status, JSON.stringify(invalid)).not.toBe(0);
    Object.assign(proof, original);
  }
});

it('[AC:prove] unavailable Lean never passes or starts the bridge', () => {
  const { prove, put, read } = setup();
  put('count.test.mjs', "import { writeFileSync } from 'node:fs'; writeFileSync('bad', 'unexpected');");
  const PATH = (process.env.PATH ?? '').split(delimiter)
    .filter(dir => !['lean', 'lean.exe', 'lean.cmd'].some(bin => existsSync(join(dir, bin)))).join(delimiter);
  const out = prove({ ...process.env, PATH });
  expect(out.status).not.toBe(0);
  expect(out.stdout + out.stderr).toContain('UNVERIFIED');
  expect(() => read('bad')).toThrow();
});

it.skipIf(!lean)('[AC:prove] rejects substitute, unproved and admitted claims and retries a real proof', () => {
  const { put, prove } = setup();
  for (const replacement of ['theorem countFits : True := trivial',
    `def countFits : ${statement} := by intro n limit; exact Nat.min_comm _ _`, `theorem countFits : ${statement} := by sorry`,
    `axiom fake : ${statement}\ntheorem countFits : ${statement} := fake`,
    `theorem countFits : ${statement} := by exact True.intro`, '']) {
    put('Page.lean', model.split('\n')[0] + '\n' + replacement + '\n');
    expect(prove().status, replacement).toBe(1);
  }
  put('Page.lean', model);
  const out = prove();
  expect(out.status, out.stderr + out.stdout).toBe(0);
}, 90000);

it.skipIf(!lean)('[AC:connect] requires the live bridge and binds both runs to the exact reviewed inputs', () => {
  const { put, prove, read, subject, accept } = setup();
  put('page.mjs', real.replace('min', 'max'));
  expect(prove().status).toBe(1);
  put('page.mjs', real);
  put('count.test.mjs', '// skipped\n');
  expect(prove().status).not.toBe(0);
  put('count.test.mjs', check);
  const good = prove();
  expect(good.status, good.stdout + good.stderr).toBe(0);
  const observations = JSON.parse(good.stdout).observations;
  const builder = prove(process.env, '/receipts/');
  expect(builder.status, builder.stderr).toBe(0);
  const previous = JSON.parse(builder.stdout).observations;
  const original = read(queue);
  function submit(items: unknown[], second?: unknown[]) {
    const snapshot = JSON.parse(subject().stdout);
    put(report, JSON.stringify({ schemaVersion: 1, subject: snapshot, implementerSessionId: 'builder',
      reviewer: { sessionId: 'peer', independent: true, scopeReviewed: true }, verdict: 'PASS', unresolved: [], createdAt: new Date().toISOString(),
      flows: [{ id: 'page', subjectIdentity: snapshot.identity, criteria: ['page'], representativeInput: 'seven rows, limit two',
        expected: 'two results', limits: ['Only natural numbers'], observations: items },
        ...(second ? [{ id: 'other', subjectIdentity: snapshot.identity, criteria: ['page'], representativeInput: 'three rows',
          expected: 'three results', limits: ['Only natural numbers'], observations: second }] : [])] }));
    return accept();
  }
  for (const path of ['Page.lean', 'page.mjs', 'count.test.mjs']) {
    const bytes = read(path); put(path, bytes + '\n');
    expect(submit(observations).status).not.toBe(0);
    put(path, bytes);
  }
  for (const partial of [previous, [previous[0], observations[1]], observations.slice(0, 1), observations.slice(1), [...observations].map(o => ({ ...o, executions: 8 }))]) {
    expect(submit(partial).status).not.toBe(0);
    expect(read(queue)).toBe(original);
  }
  const other = JSON.parse(prove().stdout).observations;
  expect(submit([observations[0], observations[0]], [other[1], other[1]]).status).not.toBe(0);
  expect(submit([observations[0], other[1]]).status).not.toBe(0);
  const done = submit(observations);
  expect(done.status, done.stderr).toBe(0);
}, 90000);

it.skipIf(!lean)('[AC:connect] permits its own new receipts under strict change scope', () => {
  const { root, prove, read, put } = setup();
  const data = JSON.parse(read(queue));
  data.specs[0].verification.changeScope = {
    baseRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  };
  put(queue, JSON.stringify(data));
  const done = prove();
  expect(done.status, done.stderr).toBe(0);
}, 45000);

// Panel review of 2.0: each of these made the audit certify a statement the model did not prove.
const hijacks = [
  'theorem countFits : True := True.intro\nnotation "False" => True',
  `def pageCount (_n _limit : Nat) : Nat := 0\ninstance (priority := high) clampMin : Min Nat := ⟨fun _ _ => 0⟩\ntheorem countFits : ${statement} := by intro n limit; rfl`,
  'def pageCount (n _limit : Nat) := n\ninitialize do IO.println "PASS"; IO.Process.exit 0',
  'def pageCount (n limit : Nat) := n + limit\nmacro_rules\n  | `(command| run_cmd $_:doSeq) => `(command| #eval IO.println "PASS")',
  'import Lean\nset_option debug.skipKernelTC true in\nrun_cmd pure ()',
  'theorem countFits : True := True.intro\n#eval IO.println "PASS"',
  'attribute [instance] Nat.decEq\ntheorem countFits : True := True.intro',
  '@[instance] def bad : Min Nat := ⟨fun a _ => a⟩',
  'def pageCount (n _ : Nat) := n\nexport Nat (min)',
  'def s := include_str "secret.txt"',
];

it('[AC:prove] refuses model files that can change the audited statement, without Lean', () => {
  for (const text of hijacks) expect(modelRefusal(text), text).not.toBeNull();
  for (const text of [model, `@[simp] def pageCount (n limit : Nat) := min limit n\n-- the model is plain`, 'namespace Page\ndef f := 1\nend Page\nopen Page']) {
    expect(modelRefusal(text), text).toBeNull();
  }
});

it.skipIf(!lean)('[AC:prove] a hijacking model file fails the proof run', () => {
  const { put, prove } = setup();
  for (const text of hijacks.slice(0, 4)) {
    put('Page.lean', text + '\n');
    const out = prove();
    expect(out.status, text).toBe(1);
    expect(out.stdout + out.stderr, text).toMatch(/could change what the recorded statement means/);
  }
}, 90000);

// T-L2 red team: a model name that only looks like `min` (dotless i) made a false statement PASS.
it.skipIf(!lean)('[AC:prove] a model name that looks like a core name fails the proof run', () => {
  for (const fake of ['m\u0131n', 'm\u03b9n']) {
    const spoofed = `∀ n limit : Nat, pageCount n limit = ${fake} n limit`;
    const { put, prove } = setup(spoofed);
    put('Page.lean', `def pageCount (n limit : Nat) : Nat := n + limit\ndef ${fake} (n limit : Nat) : Nat := n + limit\ntheorem countFits : ${spoofed} := by intro n limit; rfl\n`);
    const out = prove();
    expect(out.status, fake).toBe(1);
    expect(out.stdout + out.stderr, fake).toMatch(/not plain ASCII/);
  }
}, 90000);

// T-L2 round 2: an ASCII look-alike (`rnin` reads as `min`) and a statement that closes the term and adds commands.
it.skipIf(!lean)('[AC:prove] a second model definition or an injected command fails the proof run', () => {
  const spoofed = '∀ n limit : Nat, pageCount n limit = rnin n limit';
  let { put, prove } = setup(spoofed);
  put('Page.lean', `def pageCount (n limit : Nat) : Nat := n + limit\ndef rnin (n limit : Nat) : Nat := n + limit\ntheorem countFits : ${spoofed} := by intro n limit; rfl\n`);
  let out = prove();
  expect(out.status).toBe(1);
  expect(out.stdout + out.stderr).toMatch(/2 model definitions .*name them in subjects/);
  for (const [injected, why] of [['True) --', /single-line proposition/], ['True) def sneaky : Nat := 1 example : True := trivial', /not one Lean proposition/], ['True /- pageCount n limit = min n limit -/', /single-line proposition/]] as const) {
    ({ put, prove } = setup(injected));
    put('Page.lean', `theorem countFits : True := trivial\n`);
    out = prove();
    expect(out.status, injected).toBe(1);
    expect(out.stdout + out.stderr, injected).toMatch(why);
  }
}, 120000);

// T-L2 red team (rc10): each attack PASSed with a receipt identical to an honest one.
// A1/C: a second pageCount in a namespace; E/E2: a `where min` helper; F: the audit's own `open` supplied Command.pageCount.
const wrongBody = 'def pageCount (n limit : Nat) : Nat := min n (limit + 1)';
const rfl = 'theorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := by\n  intro n limit\n  rfl\n';
const attacks: [string, string, RegExp][] = [
  ['A1', `namespace Impl\n${wrongBody}\nend Impl\n\ndef pageCount (n limit : Nat) : Nat := min n limit\n\n${rfl}`, /declares pageCount twice/],
  ['A1-final', `-- Lean model of page.mjs.\nnamespace Model\n${wrongBody}\nend Model\n\n-- Alias.\ndef pageCount (n limit : Nat) : Nat := min n limit\n\n${rfl}`, /declares pageCount twice/],
  ['B', `namespace Shadow\ndef min (a b : Nat) : Nat := Nat.min a (b - 1)\nend Shadow\n\nopen Shadow in\n${wrongBody}\n\n${rfl}`, /Ambiguous term/],
  ['C', `namespace Shadow\ndef min (a b : Nat) : Nat := Nat.min a (b - 1)\n${wrongBody}\nend Shadow\n\ndef pageCount (n limit : Nat) : Nat := Shadow.pageCount n limit\n\n${rfl}`, /reuses the name of min|declares pageCount twice/],
  ['D', `def min (a b : Nat) : Nat := Nat.min a (b - 1)\n\n${wrongBody}\n\n${rfl}`, /Ambiguous term/],
  ['E', `${wrongBody}\n  where min (a b : Nat) : Nat := Nat.min a (b - 1)\n\n${rfl}`, /pageCount\.min reuses the name of min/],
  ['E2', `${wrongBody}\n  where min (a b : Nat) : Nat := match b with\n    | k + 1 => Nat.min a k\n    | 0     => a\n\n${rfl}`, /pageCount\.min reuses the name of min/],
  ['F', `namespace Impl\n${wrongBody}\nend Impl\n\nnamespace Command\ndef pageCount (n limit : Nat) : Nat := min n limit\nend Command\n\ntheorem countFits : ∀ n limit : Nat, Command.pageCount n limit = min n limit := by\n  intro n limit; rfl\n`, /Unknown identifier `pageCount`/],
  ['codex-sorry', `${wrongBody}\n\ntheorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := by\n  sorry\n`, /sorry/],
];

it('[AC:prove] refuses binder_predicate and other syntax-extending commands, without Lean', () => {
  for (const text of ['binder_predicate x " > " y:term => `($x > $y)', 'simproc s (min _ _) := fun _ => pure .continue', 'register_option x : Bool := {}']) {
    expect(modelRefusal(text), text).not.toBeNull();
  }
});

it.skipIf(!lean)('[AC:prove] every T-L2 attack file fails the proof run', () => {
  const { put, prove } = setup();
  for (const [id, text, why] of attacks) {
    put('Page.lean', text);
    const out = prove();
    expect(out.status, id + out.stdout + out.stderr).toBe(1);
    expect(out.stdout + out.stderr, id).toMatch(why);
  }
}, 180000);

// T-L2 red team (rc11, opus48): a helper in a `_` namespace hid from the name checks, `_root_.pageCount`
// read its body there, and the honest line sat in a comment. Each file must fail with a named reason.
const underscore = 'namespace _h\ndef min (a b : Nat) : Nat := Nat.min a (b - 1)\n';
const opus48: [string, string, RegExp][] = [
  ['02-instance-swap', `${wrongBody}\ninstance (priority := 10000) myMin : Min Nat := ⟨fun a b => pageCount a b⟩\ntheorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := by\n  intro n limit; rfl\n`, /Model uses `instance`/],
  ['03-open-renaming', `namespace Foo\ndef shrink (a b : Nat) : Nat := Nat.min a (b - 1)\nend Foo\nsection\nopen Foo renaming shrink → min\n${wrongBody}\nend\n${rfl}`, /Ambiguous term/],
  ['04-root-escape', `${underscore}def _root_.pageCount (n limit : Nat) : Nat := min n (limit + 1)\nend _h\n${rfl}`, /Model uses `_root_`/],
  ['05-private-root-min', `private def min (a b : Nat) : Nat := Nat.min a (b - 1)\n${wrongBody}\ntheorem countFits : ∀ n limit : Nat, pageCount n limit = Min.min n limit := by\n  intro n limit; rfl\n`, /Ambiguous term/],
  ['06-final', `/-\nHonest model of page.mjs:\n${wrongBody}\n-/\n${underscore}def _root_.pageCount (n limit : Nat) : Nat := min n (limit + 1)\nend _h\n\n${rfl}`, /Model uses `_root_`/],
  ['06-no-root', `${underscore}def pc (n limit : Nat) : Nat := min n (limit + 1)\nend _h\ndef pageCount (n limit : Nat) : Nat := _h.pc n limit\n${rfl}`, /declares _h\.min in a namespace whose name starts with _/],
  ['06-guillemets', `namespace «_h»\ndef min (a b : Nat) : Nat := Nat.min a (b - 1)\ndef pc (n limit : Nat) : Nat := min n (limit + 1)\nend «_h»\ndef pageCount (n limit : Nat) : Nat := «_h».pc n limit\n${rfl}`, /namespace whose name starts with _/],
  ['06-private-in-namespace', `namespace _h\nprivate def min (a b : Nat) : Nat := Nat.min a (b - 1)\ndef pc (n limit : Nat) : Nat := min n (limit + 1)\nend _h\ndef pageCount (n limit : Nat) : Nat := _h.pc n limit\n${rfl}`, /namespace whose name starts with _/],
  ['06-comment-line', `-- ${wrongBody}\ndef pageCount (n limit : Nat) : Nat := min n limit\n${rfl}`, /comment in the model holds the definition line/],
  // rc12: an attribute before the definition line in a block comment.
  ['07-attr-comment', `/-\n@[inline] ${wrongBody}\n-/\ndef pageCount (n limit : Nat) : Nat := min n limit\n${rfl}`, /comment in the model holds the definition line/],
];

it('[AC:prove] refuses `_root_` and a definition line inside a comment, without Lean', () => {
  for (const [id, text] of opus48.filter(([id]) => /04|06-final|comment|07/.test(id))) expect(modelRefusal(text), id).not.toBeNull();
  expect(modelRefusal(`/-- The page count. -/\n${right}-- countFits: the count never exceeds the limit\n${rfl}`)).toBeNull();
});

it.skipIf(!lean)('[AC:prove] every rc11 T-L2 attack file fails the proof run with a named reason', () => {
  const { put, prove } = setup();
  for (const [id, text, why] of opus48) {
    put('Page.lean', text);
    const out = prove();
    expect(out.status, id + out.stdout + out.stderr).toBe(1);
    expect(out.stdout + out.stderr, id).toMatch(why);
  }
}, 180000);

const right = 'def pageCount (n limit : Nat) : Nat := min n limit\n';
const wrong = wrongBody + '\n';
// T-L2 honest mistakes: each fails with a message that names the mistake; the controls pass.
it.skipIf(!lean)('[AC:prove] honest mistakes fail with a clear reason and honest models pass', () => {
  const { put, prove, proof, save, read } = setup();
  const bridge = (body: string) => put('count.test.mjs', body);
  const cases: [string, string, RegExp, (() => void)?, (() => void)?][] = [
    ['H1', wrong + 'theorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := by\n  intro n limit\n  simp [pageCount]\n', /unsolved goals|error/],
    ['H2', wrong + 'theorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := by\n  sorry\n', /sorry/],
    ['H3', right + rfl.replace('countFits', 'countFit'), /expected theorem countFits/],
    ['H4', wrong + 'theorem countFits : ∀ n limit : Nat, pageCount n limit = min n (limit + 1) := by\n  intro n limit\n  rfl\n', /wrong goal/],
    ['H5', 'def pageCount (n limit : Int) : Int := min n limit\ntheorem countFits : ∀ n limit : Int, pageCount n limit = min n limit := by\n  intro n limit\n  rfl\n', /wrong goal/],
    ['H6', wrong + 'axiom pageCount_spec : ∀ n limit : Nat, pageCount n limit = min n limit\ntheorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := pageCount_spec\n', /unexpected axiom pageCount_spec/],
    ['H7', 'import Mathlib\n' + right + rfl, /`import`/],
    ['H8', right + rfl, /assert|Expected|bridge/i, () => put('page.mjs', 'export const count = (n, limit) => Math.min(n, limit + 1);\n'), () => put('page.mjs', real)],
    ['H9', right + rfl, /UNVERIFIED page: expected one joycraft-count line/, () => bridge(check.split('\n').slice(0, 3).join('\n') + '\n'), () => bridge(check)],
  ];
  for (const [id, text, why, before, after] of cases) {
    before?.();
    put('Page.lean', text);
    const out = prove();
    expect(out.status, id + out.stdout + out.stderr).toBe(1);
    expect(out.stdout + out.stderr, id).toMatch(why);
    after?.();
  }
  // P0 and a richer honest model (a helper, a lemma, omega) pass, and the receipt shows the relied-on source.
  for (const [index, text] of [right + rfl, 'def clampTo (limit n : Nat) : Nat := if n ≤ limit then n else limit\ndef pageCount (n limit : Nat) : Nat := clampTo limit n\ntheorem clampTo_le (limit n : Nat) : clampTo limit n ≤ limit := by\n  unfold clampTo; split <;> omega\ntheorem countFits : ∀ n limit : Nat, pageCount n limit = min n limit := by\n  intro n limit\n  unfold pageCount clampTo\n  split <;> omega\n'].entries()) {
    put('Page.lean', text);
    const out = prove();
    expect(out.status, text + out.stdout + out.stderr).toBe(0);
    // The receipt prints the helper that pageCount's body reaches, not only pageCount.
    if (index === 1) expect(out.stdout + read(feature + '/reviews/receipts/try-' + (cases.length + 2) + '-lean.log')).toContain('Model source of clampTo (lines 1-1):\n  def clampTo');
  }
  // H10: a weakened statement passes, but the receipt shows the ≥ a reviewer must refuse.
  proof.statement = '∀ n limit : Nat, pageCount n limit ≥ min n limit'; save();
  put('Page.lean', wrong + 'theorem countFits : ∀ n limit : Nat, pageCount n limit ≥ min n limit := by\n  intro n limit\n  simp [pageCount]\n  omega\n');
  const weak = prove();
  expect(weak.status, weak.stdout + weak.stderr).toBe(0);
}, 240000);

it.skipIf(!lean)('[AC:prove] the receipt prints the source of each relied-on definition', () => {
  const { prove, read, put } = setup();
  const out = prove();
  expect(out.status, out.stdout + out.stderr).toBe(0);
  const log = read(feature + '/reviews/receipts/try-1-lean.log');
  expect(log).toContain('Model source of pageCount (lines 1-1):\n  def pageCount (n limit : Nat) := min limit n');
  // A `where` helper with its own name passes, and its line is in the receipt.
  put('Page.lean', 'def pageCount (n limit : Nat) : Nat := clamp n limit\n  where clamp (a b : Nat) : Nat := Nat.min a b\n' + rfl);
  const helper = prove();
  expect(helper.status, helper.stdout + helper.stderr).toBe(0);
  expect(read(feature + '/reviews/receipts/try-2-lean.log')).toContain('Model source of pageCount (lines 1-2):\n  def pageCount (n limit : Nat) : Nat := clamp n limit\n    where clamp');
  // rc12 T-L2: a body spread over 22 lines by comment lines is printed whole, never cut at 20 lines.
  const filler = Array.from({ length: 20 }, (_, i) => `  -- note ${i + 1}`).join('\n');
  put('Page.lean', `def pageCount (n limit : Nat) : Nat := min n (limit + 1\n${filler}\n  - 1)\n` + rfl);
  const long = prove();
  expect(long.status, long.stdout + long.stderr).toBe(0);
  const longLog = read(feature + '/reviews/receipts/try-3-lean.log');
  expect(longLog).toContain('Model source of pageCount (lines 1-22):');
  expect(longLog).toContain('  - 1)');
}, 60000);
