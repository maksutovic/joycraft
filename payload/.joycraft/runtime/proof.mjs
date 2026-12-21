import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { refuseGateRuns } from './completion.mjs';
import { measuredCount, runEvidence } from './evidence.mjs';
import { proofPlan, readLocal, requireValue, sha256, snapshot } from './identity.mjs';

const usage = `node .joycraft/runtime/proof.mjs run --queue <queue> --spec <id> --criterion <id> --receipt <fresh-prefix>
Experimental: it catches honest mistakes, not a hostile model file. Use only trusted code. Requires Lean 4 on PATH and a self-contained module of plain definitions
and theorems: no imports, notation, macros, instances, options or # commands.
Add these fields to one verification criterion, keeping its id and requirement:
{"requiredKinds":["structural","runtime"],"proof":{"file":"Page.lean","theorem":"countFits","statement":"∀ n limit : Nat, pageCount n limit = min n limit","implementation":"page.mjs","bridge":["node","count.test.mjs"]}}
The statement is one Lean proposition with no comments. It may rely on one model definition;
list more in "subjects":["encode","decode"].
Declare the Lean file as fixture, application as code, bridge script as check, and all dependencies as inputs.
The bridge must exercise the real implementation against the rule, assert results and emit one line
joycraft-count: {"id":"page","executions":2}
Use the criterion id and measured successful calls. Never count skipped or fallback paths.
Record assumptions and exclusions. Check a boundary and demonstrate a faulty edit fails.
Run commands.proofs for each selected criterion. Fix a failed proof or implementation, keep the agreed
statement fixed and rerun with a fresh prefix. Surface a false premise or unavailable tool.
Reviewers rerun independently under the feature's reviews/receipts/, compare the whole model and the bridge
line by line with the real code (a model that differs is FAIL even when Lean passes), and use both observations
from one attempt in a flow for that criterion alone. For strict change scope, declare exclusions
for earlier attempts and other evidence files, or keep exploratory captures in ignored scratch.
Lean proves the model. The application check covers only the inputs actually exercised.`;

// The audit imports the model, so anything that runs code at import or changes how the
// recorded statement reads would let the model grade itself. Refuse it, comments included.
const metaCode = /\b(import|export|initialize|builtin_initialize|set_option|macro|macro_rules|syntax|notation|infix|infixl|infixr|prefix|postfix|elab|elab_rules|run_cmd|run_elab|run_meta|instance|attribute|unsafe|implemented_by|extern|include_str|declare_syntax_cat|binder_predicate|simproc|dsimproc|register_simp_attr|register_option)\b|#[A-Za-z]|deriving\s+instance/;
const plainAttribute = /^(simp|reducible|irreducible|inline|specialize|semireducible)$/;

/** Why a model file cannot be audited, or null. Exported for tests that run without Lean. */
export function modelRefusal(text) {
  const found = metaCode.exec(text);
  if (found) return `Model uses \`${found[0].trim()}\`, which could change what the recorded statement means. Keep the model to plain definitions and theorems.`;
  if (/_root_/.test(text)) return 'Model uses `_root_`: a root definition written inside a namespace reads its body in that namespace. Declare it outside the namespace.';
  // A definition line in a comment looks like the model to a reader but is not compiled.
  for (const [comment] of text.matchAll(/\/-[\s\S]*?(?:-\/|(?![\s\S]))|--.*$/gm)) {
    const line = /^[\s/*-]*((?:@\[[^\]]*\]\s*)*(?:(?:private|protected|noncomputable|partial)\s+)*(?:def|abbrev|theorem|lemma|opaque|structure|inductive)\s+\S.*)$/m.exec(comment.replace(/^\/-|-\/$/g, '\n'));
    if (line) return `A comment in the model holds the definition line \`${line[1].trim()}\`. A reader could take it for the model. Delete it or move it out of the comment.`;
  }
  for (const [, list] of text.matchAll(/@\[([^\]]*)\]/g)) {
    const bad = list.split(',').map(item => item.trim()).find(item => !plainAttribute.test(item));
    if (bad !== undefined) return `Model uses attribute \`${bad}\`. Only simp, reducible, irreducible, inline and specialize are allowed.`;
  }
  return null;
}

function checkLean(bytes, { theorem, statement, subjects }) {
  requireValue(!/[\u0000-\u001f\u007f]/.test(statement), 'The statement must be one line of text.');
  requireValue(!/--|\/-/.test(statement), 'The statement must not hold a comment: a reader could take it for part of the claim.');
  const refusal = modelRefusal(bytes.toString('utf8'));
  requireValue(refusal === null, refusal);
  const cwd = mkdtempSync(path.join(tmpdir(), 'joycraft-proof-'));
  try {
    // A fresh module prevents a stale build or unrelated project oleans from supplying the theorem.
    const lean = (args, input) => {
      const result = spawnSync('lean', args, {
        cwd, input, encoding: 'utf8', env: { ...process.env, LEAN_PATH: cwd }, timeout: 60000,
      });
      if (result.error || result.signal) throw new Error(`UNVERIFIED Lean 4 unavailable or interrupted: ${result.error?.message ?? result.signal}`);
      requireValue(result.status === 0, (result.stdout + result.stderr).trim() || 'Lean failed');
      return result.stdout.trim();
    };
    const version = lean(['--version']);
    requireValue(version.includes('version 4.'), 'UNVERIFIED requires Lean 4');
    console.log(version);
    writeFileSync(path.join(cwd, 'Candidate.lean'), bytes);
    lean(['-DwarningAsError=true', '-Dlinter.unusedVariables=false', '-o', 'Candidate.olean', 'Candidate.lean']);
    // Audit the imported kernel declaration in a second process, independent of the proof tactic.
    // The statement is parsed as one Lean term, never pasted in as source text. It may rely
    // on one model definition (the code under test), or on the ones its `subjects` name.
    const allowed = subjects ? `some [${subjects.map(name => '`' + name).join(', ')}]` : 'none';
    const checked = lean(['-DwarningAsError=true', '-Dlinter.unusedVariables=false', '--stdin'], `import Lean.Util.CollectAxioms
import Lean.Elab.Command
import Candidate
open Lean Elab Command in
run_cmd do
  let env ← getEnv
  let stx ← match Parser.runParserCategory env \`term ${JSON.stringify(statement)} with
    | .ok s => pure s
    | .error e => throwError "the statement is not one Lean proposition: {e}"
  -- Read the statement with no namespace open: the audit's own \`open\` must not let a model name such as Command.pageCount answer for pageCount.
  let goal ← withScope (fun sc => { sc with openDecls := [], currNamespace := .anonymous }) <| liftTermElabM do
    let e ← Term.elabTerm stx (some (mkSort Level.zero))
    Term.synthesizeSyntheticMVarsNoPostponing
    instantiateMVars e
  if goal.hasMVar then throwError "the statement leaves something to infer"
  let some (.thmInfo thm) := env.find? \`${theorem} | throwError "expected theorem ${theorem} in the model file"
  unless env.getModuleIdxFor? \`${theorem} == env.getModuleIdx? \`Candidate do throwError "wrong module: ${theorem} is not declared in the model file"
  unless thm.type == goal do throwError "wrong goal"
  let modelIdx := env.getModuleIdx? \`Candidate
  let mine := goal.getUsedConstants.filter (fun c => env.getModuleIdxFor? c == modelIdx)
  -- A model name that only looks like a core name (dotless i, Greek iota) would change what the statement means.
  for c in mine do
    unless c.toString.toList.all (fun (ch : Char) => ch.toNat < 128) do throwError "the statement uses the model name {c}, which is not plain ASCII"
  -- One definition per last name, and none that reuses a Lean name: a namespaced copy
  -- (Impl.pageCount), a \`where min\` helper or a helper in a \`_\` namespace would make a visible line mean something else.
  -- Only compiler-generated names are skipped; a \`_\` prefix that a person wrote is not.
  let names : List Name := match modelIdx with
    | some i => env.header.moduleData[i.toNat]!.constNames.toList
    | none => []
  let generated (s : String) : Bool := s.startsWith "_" || s.startsWith "match_" || s.startsWith "eq_" || s.startsWith "proof_" ||
    ["splitter", "induct", "mutual_induct", "fun_cases", "rec", "recOn", "casesOn", "noConfusion", "noConfusionType", "below",
     "brecOn", "binductionOn", "ibelow", "sizeOf_spec", "ctorIdx", "toCtorIdx"].contains s
  let aux (n : Name) : Bool := match privateToUserName n with
    | .str _ s => generated s
    | _ => true
  let mut seen : List String := []
  for n in names.filter (fun n => !aux n) do
    let user := privateToUserName n
    if user.components.dropLast.any (fun p => match p with | .str _ s => s.startsWith "_" | _ => true) then
      throwError "the model declares {user} in a namespace whose name starts with _; Lean hides such names, so use a plain namespace"
    let last : String := match user with | .str _ s => s | _ => user.toString
    if seen.contains last then throwError "the model declares {last} twice ({user}); keep one definition per name"
    seen := last :: seen
    let core := (ResolveName.resolveGlobalName env {} .anonymous [] (Name.mkSimple last)).filter (fun (c, _) => env.getModuleIdxFor? c != modelIdx)
    unless core.isEmpty do
      throwError "the model declaration {user} reuses the name of {last} from Lean; rename it"
  -- Every model constant the relied-on definitions reach, so a helper in a body shows in the receipt.
  let mut reached : Array Name := #[]
  let mut todo : List Name := mine.toList
  for _ in [0:100000] do
    match todo with
    | [] => break
    | c :: rest =>
      todo := rest
      unless reached.contains c do
        reached := reached.push c
        if let some info := env.find? c then
          let used := info.type.getUsedConstants ++ ((info.value? true).map (·.getUsedConstants)).getD #[]
          todo := todo ++ (used.filter (fun d => env.getModuleIdxFor? d == modelIdx)).toList
  let allowed : Option (List Name) := ${allowed}
  match allowed with
  | some names => for c in mine do unless names.contains c do throwError "the statement uses the model definition {c}, which subjects does not name"
  | none => if mine.size > 1 then throwError "the statement uses {mine.size} model definitions {mine.toList}; name them in subjects"
  for ax in (← collectAxioms \`${theorem}) do
    unless [\`\`propext, \`\`Classical.choice, \`\`Quot.sound].contains ax do throwError "unexpected axiom {ax}"
  let shown := toString (← liftTermElabM (Meta.ppExpr goal))
  logInfo m!"ELAB {shown.replace "\n" " "}"
  for c in reached do
    if let some r ← findDeclarationRanges? c then logInfo m!"DEF {c} {r.range.pos.line} {r.range.endPos.line}"
  logInfo m!"PASS {mine.toList}"
`);
    const relied = /^ELAB (.*)\n((?:DEF \S+ \d+ \d+\n)*)PASS \[(.*)\]$/.exec(checked);
    requireValue(relied, `Lean audit was inconclusive: ${checked}`);
    console.log(`PASS ${theorem}: ${statement}`);
    console.log(`Lean read the statement as: ${relied[1]}`);
    console.log(`The statement relies on these model definitions: ${relied[3] || 'none'}. Check that each is the code under test, and read the whole proposition above.`);
    // Print the source of each model definition the relied-on ones reach, so the receipt shows a `where` helper,
    // a body helper or other code a first line hides.
    const lines = bytes.toString('utf8').split('\n');
    const shown = new Set();
    for (const [, name, start, end] of relied[2].matchAll(/DEF (\S+) (\d+) (\d+)/g)) {
      if (shown.has(`${start}-${end}`)) continue;
      shown.add(`${start}-${end}`);
      // Every line, never a prefix: a cut body can show a reviewer code that Lean did not compile.
      const body = lines.slice(Number(start) - 1, Number(end));
      console.log(`Model source of ${name} (lines ${start}-${end}):\n${body.map(line => '  ' + line).join('\n')}`);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

async function main([mode, ...args]) {
  if (mode === '--help') return console.log(usage);
  const flags = new Set(['--queue', '--spec', '--criterion', '--receipt']);
  const options = {};
  requireValue(mode === 'run' || mode === 'lean', usage);
  for (let i = 0; i < args.length; i += 2) {
    requireValue(flags.delete(args[i]) && args[i + 1]?.trim(), usage);
    options[args[i]] = args[i + 1];
  }
  requireValue(!flags.size, usage);
  const root = process.cwd();
  const prefix = options['--receipt'];
  const artifactPaths = [prefix + '-lean.log', prefix + '-bridge.log'];
  const current = () => snapshot({ root, queuePath: options['--queue'], specId: Number(options['--spec']), artifactPaths });
  const subject = current();
  const criterion = subject.criteria.find(item => item.id === options['--criterion']);
  requireValue(criterion?.proof, 'Select a declared proof criterion');
  const { proof, id } = criterion;
  const plan = proofPlan(subject, criterion, prefix);
  if (mode === 'lean') {
    const bytes = readLocal(root, proof.file);
    requireValue(subject.inputs.some(input => input.path === proof.file && input.sha256 === sha256(bytes)), 'Model changed');
    return checkLean(bytes, proof);
  }
  refuseGateRuns(root, { flows: [{ observations: [{ command: { argv: plan.bridge } }] }] });
  const capture = async step => {
    const receipt = `${prefix}-${step}.log`;
    const { command, receipts, timedOut, tail } = await runEvidence({
      root, argv: plan[step], receipt, timeoutMs: 210000, proofBinding: plan.binding,
    });
    requireValue(!timedOut && command.exitCode === 0, `${receipt}: ${timedOut ? 'UNVERIFIED timeout' : tail || 'check failed'}`);
    requireValue(proofPlan(current(), criterion, prefix).binding === plan.binding, 'Inputs changed during the check');
    return { command, receipts, result: 'PASS' };
  };
  const lean = await capture('lean');
  const bridge = await capture('bridge');
  const bytes = readLocal(root, bridge.receipts[0].path);
  requireValue(sha256(bytes) === bridge.receipts[0].sha256, 'Bridge output changed');
  const executions = measuredCount(bytes, id);
  requireValue(executions >= (criterion.minExecutions ?? 1), `UNVERIFIED ${id}: expected one joycraft-count line measuring at least ${criterion.minExecutions ?? 1} successful calls in ${bridge.receipts[0].path}`);
  console.log(JSON.stringify({ observations: [
    { ...lean, kind: 'structural', method: 'command', actual: `Lean checked ${proof.theorem}: ${proof.statement}` },
    { ...bridge, kind: 'runtime', method: 'test', executions, actual: `${proof.implementation} bridge reported ${executions} successful calls for ${id}` },
  ] }));
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) main(process.argv.slice(2)).catch(error => {
  const unavailable = error.code === 'ENOENT' || /UNVERIFIED|Could not start/.test(error.message);
  const detail = error.message.replace(/^UNVERIFIED /, '');
  console.error(`${unavailable ? 'UNVERIFIED' : 'FAIL'} ${detail}\nRepair the check, proof or implementation and retry with a fresh receipt prefix. Preserve the agreed statement.`);
  process.exitCode = 1;
});
