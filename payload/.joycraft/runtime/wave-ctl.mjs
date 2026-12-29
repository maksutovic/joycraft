import { createHash } from 'node:crypto';
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectEnv } from './main.mjs';
import { oldVersionNote } from './coordinator.mjs';
import { globToRegExp, readConfig, readOnlyChange, requireWritable } from './config.mjs';

// The wave path is Antigravity's optional fast loop. Every write it makes is
// bounded: init refuses a slug that already has a feature folder, archive or
// queue; finalize commits only the files the receipt the reviewer passed
// lists, with the same bytes, and moves only the folder this wave created.

const DEFAULT_HIGH_RISK_PATTERNS = [
  /(^|\/)auth(\/|\.|[-_])/i,
  /(^|\/)security(\/|\.|[-_])/i,
  /(^|\/)crypto(\/|\.|[-_])/i,
  /(^|\/)migrations?(\/|\.)/i,
  /(^|\/)billing(\/|\.|[-_])/i,
  /(^|\/)payments?(\/|\.|[-_])/i,
  /(^|\/)rls(\/|\.|[-_])/i,
  /(^|\/)permissions?(\/|\.|[-_])/i,
  /\.sql$/i,
];

/** Select deterministic cold-reviewer tier, agent name, and runtime model alias. */
export function selectReviewTier({ reviewConfig, changedFiles = [], securityFlags = [], failCount = 0, forceDeep = false, docFolders = ['joycraft', 'docs'] } = {}) {
  const cfg = {
    model: reviewConfig?.model ?? 'auto',
    escalateTo: reviewConfig?.escalateTo ?? 'inherit',
    highRiskPaths: Array.isArray(reviewConfig?.highRiskPaths) ? reviewConfig.highRiskPaths : [],
  };
  if (forceDeep) {
    return { tier: 'deep', agent: 'joycraft-wave-reviewer-deep', model: cfg.escalateTo, reasons: ['explicit-deep-request'] };
  }
  if (cfg.model !== 'auto') {
    return cfg.model === 'flash'
      ? { tier: 'fast', agent: 'joycraft-wave-reviewer', model: 'flash', reasons: ['config-fixed-model'] }
      : { tier: 'deep', agent: 'joycraft-wave-reviewer-deep', model: cfg.model, reasons: ['config-fixed-model'] };
  }
  const customMatchers = cfg.highRiskPaths.map(globToRegExp);
  const reasons = [];
  let pathMatches = 0;
  for (const rel of changedFiles) {
    if (!rel || rel.startsWith('.joycraft/') || docFolders.some((folder) => rel.startsWith(`${folder}/`))) continue;
    const isHighRisk = DEFAULT_HIGH_RISK_PATTERNS.some((pattern) => pattern.test(rel))
      || customMatchers.some((pattern) => pattern.test(rel));
    if (isHighRisk) {
      if (pathMatches < 5) reasons.push(`high-risk-path:${rel}`);
      pathMatches += 1;
    }
  }
  if (securityFlags.length > 0) reasons.push(`security-flags:${securityFlags.length}`);
  if (Number(failCount) >= 2) reasons.push(`repeated-review-fail:${Number(failCount)}`);
  if (reasons.length > 0) {
    return { tier: 'deep', agent: 'joycraft-wave-reviewer-deep', model: cfg.escalateTo, reasons };
  }
  return { tier: 'fast', agent: 'joycraft-wave-reviewer', model: 'flash', reasons: ['standard-diff'] };
}

function parseArgs(argv) {
  const cmd = argv[0];
  const flags = {};
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return { cmd, flags };
}

function runShell(command, cwd, timeoutMs = 120_000) {
  try {
    const out = execSync(command, {
      cwd,
      env: projectEnv(),
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 20 * 1024 * 1024,
    });
    return { ok: true, status: 0, output: out };
  } catch (err) {
    return {
      ok: false,
      status: err.status ?? 1,
      timedOut: err.code === 'ETIMEDOUT',
      output: `${err.stdout ?? ''}\n${err.stderr ?? ''}`.trim(),
    };
  }
}

// Commits carry the project's own Git identity; pathspecs are literal file names.
function git(cwd, args) {
  return execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  }).trim();
}

const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return null; } };
const hasIdentity = (cwd) => ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].every((name) => tryGit(cwd, ['-c', 'user.useConfigOnly=true', 'var', name]) !== null);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The slug names one folder under paths.features and paths.archive, never a path. */
function readSlug(flags, cmd) {
  const slug = String(flags.slug === true ? '' : (flags.slug ?? '')).trim();
  if (!slug) throw new Error(`wave-ctl ${cmd} requires --slug <slug>`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`wave-ctl ${cmd} refused: --slug must be a lowercase name of letters, digits and hyphens, got "${slug}"`);
  return slug;
}

function wavePaths(cwd, slug) {
  const paths = readConfig(cwd).paths;
  return { paths, feature: `${paths.features}/${slug}`, archive: `${paths.archive}/${slug}`, state: `.joycraft/local/wave-${slug}.json` };
}

/** A path relative to the project root, in either separator, that the mutation copy leaves out. */
export function skipInCopy(rel) {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  return parts.some((part) => part === 'node_modules' || part === '.git')
    || parts[0] === 'dist'
    || (parts[0] === '.joycraft' && parts[1] === 'local');
}

/**
 * Every path that differs from `baseSha` in the working tree (tracked or not,
 * deletions included), with the sha256 of its bytes or null when deleted.
 * `.joycraft/local/` and paths whose bytes still match the snapshot taken at
 * init (the owner's own work in progress) are not the wave's.
 */
function waveTree(cwd, baseSha, preexisting = {}) {
  const names = new Set();
  const list = (args) => git(cwd, args).split('\0').filter(Boolean);
  for (const name of list(['diff', '--relative', '--name-only', '--no-renames', '-z', baseSha])) names.add(name);
  for (const name of list(['ls-files', '--others', '--exclude-standard', '-z'])) names.add(name);
  const tree = Object.create(null);
  for (const name of [...names].sort()) {
    if (name.startsWith('.joycraft/local/')) continue;
    const full = join(cwd, name);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    const hash = !stat ? null : stat.isFile() ? sha256(readFileSync(full)) : sha256(`${stat.isSymbolicLink() ? 'link' : 'other'}:${stat.isSymbolicLink() ? readlinkSync(full) : name}`);
    if (Object.hasOwn(preexisting, name) && preexisting[name] === hash) continue;
    tree[name] = hash;
  }
  return tree;
}

/** The wave's own tree and, apart from it, the paths in a read-only folder: a wave never reviews or commits those. */
function splitReadOnly(cwd, paths, all) {
  const tree = Object.create(null);
  const readOnly = [];
  for (const [name, hash] of Object.entries(all)) {
    if (readOnlyChange(paths, name, cwd)) readOnly.push(name); else tree[name] = hash;
  }
  return { tree, readOnly };
}

const readOnlyNote = (readOnly) => (readOnly.length ? { readOnly, readOnlyNote: `Not in this wave: these files are in a read-only folder and stay as they are. Tell the user. An edit you made there is yours to take back; a change you did not make is the owner's.` } : {});

/** The project's recorded test command. Never a guess: a test runner the project does not use proves nothing. */
function testCommand(flags, tests, scripts) {
  if (typeof flags['test-cmd'] === 'string') return flags['test-cmd'];
  const recorded = tests.gate ?? tests.full ?? (tests.focused?.includes('{files}') ? undefined : tests.focused);
  if (recorded) return recorded;
  if (scripts.test) return 'npm test';
  throw new Error('wave-ctl verify stopped: no test command is recorded, so nothing was checked. Record the command that runs the project\'s tests as tests.gate in joycraft.yaml, or pass --test-cmd "<command>", then run verify again.');
}

function safeRead(filePath) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
}

function readPackageScripts(cwd) {
  const raw = safeRead(join(cwd, 'package.json'));
  if (!raw) return {};
  try { return JSON.parse(raw).scripts ?? {}; } catch { return {}; }
}

function listRepoFiles(cwd) {
  try {
    return execFileSync('git', ['ls-files'], { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).trim()
      .split(/\r?\n/)
      .filter((f) => f && !f.startsWith('.joycraft/') && !f.startsWith('.agents/') && !f.startsWith('node_modules/') && !f.startsWith('dist/'))
      .slice(0, 120);
  } catch {
    return [];
  }
}

/**
 * The pages the Context Map in AGENTS.md maps, wherever joycraft.yaml keeps
 * them. A table under a Records heading is an audit trail to search on
 * demand, and a page no map row reaches is working material: neither is read.
 */
function collectContextSlice(cwd, paths) {
  const slice = [];
  const agents = safeRead(join(cwd, 'AGENTS.md'));
  if (!agents) return slice;
  const seen = new Set();
  let records = false;
  for (const line of agents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      if (trimmed) records = /records/i.test(trimmed);
      continue;
    }
    if (records) continue;
    for (const m of trimmed.matchAll(/`([^`\s]+\.md)`/g)) {
      const rel = m[1];
      if (seen.has(rel) || !rel.includes('/') || rel.startsWith('.joycraft/') || rel.split('/').includes('..')) continue;
      if ([paths.features, paths.archive].some((folder) => rel.startsWith(`${folder}/`))) continue;
      seen.add(rel);
      const text = safeRead(join(cwd, rel));
      if (text) slice.push({ path: rel, content: text.slice(0, 4000) });
    }
  }
  return slice;
}

function ensureLocalGitignore(cwd) {
  const giPath = join(cwd, '.gitignore');
  const existing = safeRead(giPath) ?? '';
  if (!existing.includes('.joycraft/local')) {
    requireWritable(cwd, '.gitignore', 'Ask the owner to add .joycraft/local/ to .gitignore. ');
    const next = existing ? `${existing.trimEnd()}\n.joycraft/local/\n` : '.joycraft/local/\n';
    writeFileSync(giPath, next);
  }
}

function handleInit(cwd, flags) {
  const slug = readSlug(flags, 'init');
  const where = wavePaths(cwd, slug);
  for (const folder of [where.feature, where.archive]) {
    if (existsSync(join(cwd, folder))) {
      throw new Error(`wave-ctl init refused: ${folder}/ already exists. A wave writes only a new feature folder; choose another slug, or continue that work through the Joycraft queue.`);
    }
  }
  const mode = String(flags.mode || 'direct');
  const title = String(flags.title || slug);
  const modules = typeof flags.modules === 'string'
    ? flags.modules.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  ensureLocalGitignore(cwd);
  const baseSha = git(cwd, ['rev-parse', 'HEAD']);
  // The owner's uncommitted work at the start is not the wave's, unless the wave changes it.
  const preexisting = waveTree(cwd, baseSha);
  const reviewConfig = readConfig(cwd).review;
  const contextSlice = collectContextSlice(cwd, where.paths);
  const scripts = readPackageScripts(cwd);
  const repoFiles = listRepoFiles(cwd);

  const featureDir = join(cwd, where.feature);
  mkdirSync(featureDir, { recursive: true });
  writeFileSync(join(featureDir, 'brief.md'), [
    `# ${title}`,
    '',
    `- Slug: \`${slug}\``,
    `- Mode: \`${mode}\``,
    ...(modules.length ? [`- Modules: ${modules.map((m) => `\`${m}\``).join(', ')}`] : []),
    `- Base SHA: \`${baseSha}\``,
    '',
  ].join('\n'), { flag: 'wx' });

  const localDir = join(cwd, '.joycraft', 'local');
  mkdirSync(localDir, { recursive: true });
  const statePath = join(cwd, where.state);
  const state = {
    slug,
    mode,
    title,
    modules,
    baseSha,
    feature: where.feature,
    preexisting,
    verifyCount: 0,
    failCount: 0,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

  console.log(JSON.stringify({
    ok: true,
    slug,
    mode,
    modules,
    baseSha,
    reviewConfig,
    scripts,
    repoFiles,
    briefPath: `${where.feature}/brief.md`,
    contextSlice,
    // Tries the tools this work needs while the user is there; it prints what to tell them.
    preflight: 'node .joycraft/runtime/preflight.mjs',
  }, null, 2));
}

function scanSecurityAndTautology(cwd, files) {
  const flags = [];
  for (const rel of files) {
    if (!/\.(ts|tsx|js|jsx|mjs)$/.test(rel)) continue;
    const full = join(cwd, rel);
    const text = safeRead(full);
    if (!text) continue;
    const isTest = /\.(test|spec)\./.test(rel) || rel.includes('/tests/') || rel.startsWith('tests/');
    if (!isTest) {
      for (const m of text.matchAll(/\bfetch\s*\(/g)) {
        const idx = m.index ?? 0;
        const window = text.slice(idx, idx + 400);
        if (!/\bredirect\s*:/.test(window)) {
          const lineNum = text.slice(0, idx).split('\n').length;
          flags.push({
            kind: 'ssrf-redirect-hazard',
            file: rel,
            line: lineNum,
            detail: 'Outbound fetch() call omits explicit `redirect` policy (e.g. redirect: "error" or "manual")',
          });
        }
      }
    } else {
      if (/\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(/.test(text)) {
        flags.push({
          kind: 'skipped-or-focused-test',
          file: rel,
          line: 1,
          detail: 'Test file uses .skip/.only/.todo',
        });
      }
      if (/hmac|x-webhook-signature/i.test(text) && !/node:crypto|from\s+['"]crypto['"]|require\(['"]crypto['"]\)/.test(text)) {
        flags.push({
          kind: 'tautological-hmac-test',
          file: rel,
          line: 1,
          detail: 'Test references HMAC/signature without importing node:crypto as an independent oracle',
        });
      }
    }
  }
  return flags;
}

/**
 * Replace the first call whose prefix (ending at its opening `(`) matches `prefixRegex`,
 * scanning balanced parentheses while skipping string literals, template literals, and comments.
 * Returns `src` unchanged if no match exists or parentheses never balance.
 */
export function replaceBalancedCall(src, prefixRegex, replacement) {
  const match = prefixRegex.exec(src);
  if (!match) return src;
  const openIndex = match.index + match[0].length - 1;
  if (src[openIndex] !== '(') return src;
  let depth = 1;
  let i = openIndex + 1;
  // Stack of pending template-literal brace depths (each entry is the brace depth inside a `${...}`).
  const templateBraces = [];
  while (i < src.length && depth > 0) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "'" || ch === '"') {
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === ch) { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '$' && src[i + 1] === '{') {
          templateBraces.push(1);
          i += 2;
          break;
        }
        if (src[i] === '`') { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (templateBraces.length) {
      if (ch === '{') {
        templateBraces[templateBraces.length - 1] += 1;
        i += 1;
        continue;
      }
      if (ch === '}') {
        templateBraces[templateBraces.length - 1] -= 1;
        i += 1;
        if (templateBraces[templateBraces.length - 1] === 0) {
          templateBraces.pop();
          // Resume scanning the enclosing template literal until its closing backtick or next `${`.
          while (i < src.length) {
            if (src[i] === '\\') { i += 2; continue; }
            if (src[i] === '$' && src[i + 1] === '{') {
              templateBraces.push(1);
              i += 2;
              break;
            }
            if (src[i] === '`') { i += 1; break; }
            i += 1;
          }
        }
        continue;
      }
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (depth === 0) return `${src.slice(0, match.index)}${replacement}${src.slice(i + 1)}`;
    i += 1;
  }
  return src;
}

const SYNTAX_ERROR_OUTPUT = /\bSyntaxError:|Unexpected token|Parse error|Transform failed with \d+ error|\bTS10\d\d\b|\bTS1109\b/;

export function isValidMutantFile(filePath) {
  if (!/\.(js|mjs|cjs)$/.test(filePath)) return true;
  const check = spawnSync(process.execPath, ['--check', filePath], { encoding: 'utf8', timeout: 10_000 });
  return check.status === 0;
}

export const MUTANT_RULES = [
  {
    id: 'drop-redirect-option',
    match: /\bredirect\s*:\s*['"](?:manual|error)['"]/,
    replace: (src) => src.replace(/\bredirect\s*:\s*['"](?:manual|error)['"]/, "redirect: 'follow'"),
  },
  {
    id: 'suppress-throw-guard',
    match: /\bthrow\s+new\s+\w*Error\s*\(/,
    replace: (src) => replaceBalancedCall(src, /\bthrow\s+new\s+\w*Error\s*\(/, 'void 0 /* mutant suppressed throw */'),
  },
  {
    id: 'break-min-clamp',
    match: /\bMath\.min\s*\(/,
    replace: (src) => replaceBalancedCall(src, /\bMath\.min\s*\(/, '0 /* mutant clamp */'),
  },
  {
    id: 'bypass-void-guard',
    match: /===\s*['"]void['"]/,
    replace: (src) => src.replace(/===\s*['"]void['"]/, '=== "__never_void__"'),
  },
];

export function runFastMutationProbes(cwd, files, testCmd, rules = MUTANT_RULES) {
  const candidates = files.filter((rel) =>
    /\.(ts|tsx|js|mjs)$/.test(rel)
    && !/\.(test|spec)\./.test(rel)
    && !rel.startsWith('tests/')
    && !rel.includes('/tests/')
    && !rel.startsWith('.joycraft/')
    && !rel.startsWith('dist/'),
  );
  const details = [];
  let attempted = 0;
  let caught = 0;
  let survived = 0;

  for (const rel of candidates) {
    if (attempted >= 2) break;
    const full = join(cwd, rel);
    const orig = safeRead(full);
    if (!orig) continue;
    for (const rule of rules) {
      if (attempted >= 2) break;
      if (!rule.match.test(orig)) continue;
      const mutated = rule.replace(orig);
      if (mutated === orig) continue;

      attempted += 1;
      const tmp = mkdtempSync(join(tmpdir(), 'joycraft-mut-'));
      try {
        cpSync(cwd, tmp, { recursive: true, filter: (src) => !skipInCopy(relative(cwd, src)) });
        const srcNm = join(cwd, 'node_modules');
        if (existsSync(srcNm) && !existsSync(join(tmp, 'node_modules'))) {
          symlinkSync(realpathSync(srcNm), join(tmp, 'node_modules'), 'dir');
        }
        const mutatedPath = join(tmp, rel);
        writeFileSync(mutatedPath, mutated);
        if (!isValidMutantFile(mutatedPath)) {
          // An unparseable mutant proves nothing about the tests; never score syntax errors as caught.
          details.push({ id: rule.id, file: rel, status: 'invalid-syntax' });
          continue;
        }
        const res = runShell(testCmd, tmp, 45_000);
        if (res.timedOut) {
          // A slow suite says nothing about the mutant.
          details.push({ id: rule.id, file: rel, status: 'timed-out' });
        } else if (!res.ok) {
          if (SYNTAX_ERROR_OUTPUT.test(res.output || '')) {
            details.push({ id: rule.id, file: rel, status: 'invalid-syntax' });
          } else {
            caught += 1;
            details.push({ id: rule.id, file: rel, status: 'caught' });
          }
        } else {
          survived += 1;
          details.push({ id: rule.id, file: rel, status: 'survived' });
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      break;
    }
  }
  return { attempted, caught, survived, details };
}

function readState(cwd, where) {
  const raw = safeRead(join(cwd, where.state));
  return raw ? JSON.parse(raw) : null;
}

function handleVerify(cwd, flags) {
  const slug = readSlug(flags, 'verify');
  const where = wavePaths(cwd, slug);
  const delta = Boolean(flags.delta);

  ensureLocalGitignore(cwd);
  const localDir = join(cwd, '.joycraft', 'local');
  const receiptsDir = join(localDir, 'receipts');
  mkdirSync(receiptsDir, { recursive: true });

  const statePath = join(cwd, where.state);
  const state = readState(cwd, where);
  const baseSha = String(flags.base || state?.baseSha || git(cwd, ['rev-parse', 'HEAD']));

  const scripts = readPackageScripts(cwd);
  const testCmd = testCommand(flags, readConfig(cwd).tests, scripts);

  const typecheckRes = scripts.typecheck ? runShell('npm run typecheck', cwd) : { ok: true, output: 'no typecheck script' };
  const buildRes = scripts.build ? runShell('npm run build', cwd) : { ok: true, output: 'no build script' };
  const testRes = runShell(testCmd, cwd, 600_000);

  // The reviewed tree: the wave's paths and their bytes after the checks ran.
  const { tree, readOnly } = splitReadOnly(cwd, where.paths, waveTree(cwd, baseSha, state?.preexisting));
  const files = Object.keys(tree);
  const tracked = new Set(files.length ? git(cwd, ['ls-files', '-z', '--', ...files]).split('\0').filter(Boolean) : []);
  const statusShort = execFileSync('git', ['status', '--porcelain', '-uall', '--', '.'], { cwd, encoding: 'utf8' }).trim();
  let diffStat = '';
  let diffBody = '';
  const inBase = files.filter((rel) => tracked.has(rel) || tree[rel] === null);
  if (inBase.length) {
    try {
      diffStat = git(cwd, ['diff', '--relative', '--stat', '--no-renames', baseSha, '--', ...inBase]);
      diffBody = git(cwd, ['diff', '--relative', '--no-renames', baseSha, '--', ...inBase]);
    } catch {}
  }

  const untrackedPreviews = [];
  for (const rel of files) {
    if (!tracked.has(rel) && tree[rel] !== null) {
      const content = safeRead(join(cwd, rel));
      if (content !== null) {
        untrackedPreviews.push(`=== NEW FILE: ${rel} ===\n${content.includes('\0') ? '(binary file, not shown)' : content}`);
      }
    }
  }

  const combinedPatch = [diffBody, ...untrackedPreviews].filter(Boolean).join('\n\n');
  const diffRel = `.joycraft/local/wave-${slug}-diff.patch`;
  writeFileSync(join(cwd, diffRel), combinedPatch);

  const securityFlags = scanSecurityAndTautology(cwd, files.filter((rel) => tree[rel] !== null));
  const mutationProbes = (!delta && typecheckRes.ok && testRes.ok)
    ? runFastMutationProbes(cwd, files, testCmd)
    : { attempted: 0, caught: 0, survived: 0, skipped: delta ? 'delta' : 'checks-failed', details: [] };

  const reviewConfig = readConfig(cwd).review;
  const failCount = Number(state?.failCount ?? 0);
  if (state) {
    state.verifyCount = Number(state.verifyCount ?? 0) + 1;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  }
  const reviewTier = selectReviewTier({
    reviewConfig,
    changedFiles: files,
    securityFlags,
    failCount,
    forceDeep: Boolean(flags.deep),
    docFolders: [where.paths.features, where.paths.archive, where.paths.context],
  });

  const ok = Boolean(typecheckRes.ok && buildRes.ok && testRes.ok);
  const testLines = testRes.output.split(/\r?\n/).filter(Boolean);
  const testSummary = testLines.slice(-6).join(' | ').slice(0, 400);
  const patchLines = combinedPatch ? combinedPatch.split('\n') : [];

  const dossierCore = {
    slug,
    baseSha,
    delta,
    verifiedAt: new Date().toISOString(),
    ok,
    typecheckOk: typecheckRes.ok,
    buildOk: buildRes.ok,
    testCommand: testCmd,
    testsOk: testRes.ok,
    testSummary,
    typecheckError: typecheckRes.ok ? null : typecheckRes.output.slice(-600),
    buildError: buildRes.ok ? null : buildRes.output.slice(-600),
    testError: testRes.ok ? null : testRes.output.slice(-800),
    securityFlags,
    mutationProbes,
    reviewTier,
    changedFiles: files,
    ...readOnlyNote(readOnly),
    tree,
    gitStatusShort: statusShort,
    diffStat,
    diffPath: diffRel,
    diffLines: patchLines.length,
    diffPreview: patchLines.slice(0, 120).join('\n'),
  };

  const receiptSha256 = sha256(JSON.stringify(dossierCore));
  const receiptRel = `.joycraft/local/receipts/${slug}-verify.json`;
  const receipt = { ...dossierCore, receiptPath: receiptRel, receiptSha256 };
  writeFileSync(join(cwd, receiptRel), `${JSON.stringify(receipt, null, 2)}\n`);

  console.log(JSON.stringify(receipt, null, 2));
}

function handleReviewTier(cwd, flags) {
  const slug = readSlug(flags, 'review-tier');
  const where = wavePaths(cwd, slug);
  const statePath = join(cwd, where.state);
  const state = readState(cwd, where);

  let failCount = Number(state?.failCount ?? 0);
  if (flags.failed) {
    failCount += 1;
    if (state) {
      state.failCount = failCount;
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    }
  }

  const reviewConfig = readConfig(cwd).review;
  const baseSha = String(flags.base || state?.baseSha || git(cwd, ['rev-parse', 'HEAD']));
  const files = Object.keys(splitReadOnly(cwd, where.paths, waveTree(cwd, baseSha, state?.preexisting)).tree);
  const tierInfo = selectReviewTier({
    reviewConfig,
    changedFiles: files,
    failCount,
    forceDeep: Boolean(flags.deep),
    docFolders: [where.paths.features, where.paths.archive, where.paths.context],
  });

  console.log(JSON.stringify({
    ok: true,
    slug,
    ...tierInfo,
    failCount,
    changedFilesCount: files.length,
  }, null, 2));
}

function handleFinalize(cwd, flags) {
  const slug = readSlug(flags, 'finalize');
  const verdict = String(flags.verdict || '').trim().toUpperCase();
  const summary = String(flags.summary === true ? '' : (flags.summary ?? '')).trim();
  const message = String(flags.message === true ? '' : (flags.message || `feat(${slug}): finalize verified wave`)).trim();
  const receiptId = String(flags.receipt === true ? '' : (flags.receipt ?? '')).trim().toLowerCase();
  if (verdict !== 'PASS') throw new Error(`wave-ctl finalize refused: expected --verdict PASS, got "${verdict}"`);
  if (!receiptId) throw new Error('wave-ctl finalize refused: pass --receipt <receiptSha256>, the RECEIPT line of the review that passed.');

  const where = wavePaths(cwd, slug);
  const state = readState(cwd, where);
  if (!state || state.feature !== where.feature) throw new Error(`wave-ctl finalize refused: no open wave for ${slug}. Run init first.`);
  const receiptPath = join(cwd, '.joycraft', 'local', 'receipts', `${slug}-verify.json`);
  const receiptRaw = safeRead(receiptPath);
  if (!receiptRaw) throw new Error(`Missing verification receipt: ${receiptPath}. Run verify first.`);
  const { receiptPath: _path, receiptSha256, ...core } = JSON.parse(receiptRaw);
  if (receiptSha256 !== sha256(JSON.stringify(core))) throw new Error('wave-ctl finalize refused: the verification receipt does not match its own digest. Run verify again.');
  if (receiptId !== receiptSha256) throw new Error(`wave-ctl finalize refused: --receipt ${receiptId.slice(0, 12)} is not the latest verification receipt (${receiptSha256.slice(0, 12)}). Review the latest receipt.`);
  if (!core.ok) throw new Error('Cannot finalize: latest verification receipt has ok=false');
  if (!core.tree || core.baseSha !== state.baseSha) throw new Error('wave-ctl finalize refused: the receipt does not belong to this wave. Run verify again.');

  if (existsSync(join(cwd, where.archive))) throw new Error(`wave-ctl finalize refused: ${where.archive}/ already exists. Nothing was moved or committed.`);

  // The tree now must be the tree that was reviewed: same paths, same bytes.
  const { tree: now, readOnly } = splitReadOnly(cwd, where.paths, waveTree(cwd, state.baseSha, state.preexisting));
  const drift = [...new Set([...Object.keys(now), ...Object.keys(core.tree)])].filter((rel) => now[rel] !== core.tree[rel]).sort();
  if (drift.length) {
    throw new Error(`wave-ctl finalize refused: nothing was moved or committed. These files changed after verify: ${drift.join(', ')}. Run verify again and get a new review.`);
  }
  if (!hasIdentity(cwd)) throw new Error('wave-ctl finalize refused: Git has no user name and email. Set them with `git config user.name` and `git config user.email`.');

  // Move the whole folder this wave created, as close.mjs does; never delete inside it.
  const files = Object.keys(core.tree);
  const prefix = `${where.feature}/`;
  const moved = existsSync(join(cwd, where.feature));
  if (moved) {
    mkdirSync(dirname(join(cwd, where.archive)), { recursive: true });
    renameSync(join(cwd, where.feature), join(cwd, where.archive));
  }
  const scope = new Set(files.map((rel) => (moved && rel.startsWith(prefix) ? `${where.archive}/${rel.slice(prefix.length)}` : rel)));
  if (moved) {
    for (const rel of git(cwd, ['ls-files', '-z', '--', where.feature]).split('\0').filter(Boolean)) scope.add(rel);
  }
  const pathspec = [...scope].sort();
  let commitSha = git(cwd, ['rev-parse', 'HEAD']);
  if (pathspec.length) {
    git(cwd, ['add', '-A', '--', ...pathspec]);
    const known = git(cwd, ['ls-files', '-z', '--cached', '--', ...pathspec]).split('\0').filter(Boolean);
    const inHead = git(cwd, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...pathspec]).split('\0').filter(Boolean);
    const commitPaths = [...new Set([...known, ...inHead])].sort();
    if (commitPaths.length) {
      try {
        git(cwd, [
          'commit',
          '-q',
          '-m', message,
          ...(summary ? ['-m', summary] : []),
          '-m', `Joycraft-Wave: ${slug}\nJoycraft-Receipt: ${receiptSha256}`,
          '--only', '--', ...commitPaths,
        ]);
      } catch (error) {
        throw new Error(`git commit failed. The wave's files are staged${moved ? ` and its folder is in ${where.archive}/` : ''}. Fix the cause, then commit them.\n${String(error.stderr ?? error.message).trim()}`);
      }
      commitSha = git(cwd, ['rev-parse', 'HEAD']);
    }
  }
  rmSync(join(cwd, where.state), { force: true });

  const started = oldVersionNote(cwd);
  console.log(JSON.stringify({
    ok: true,
    slug,
    commitSha,
    receiptSha256,
    archivedBrief: `${where.archive}/brief.md`,
    ...readOnlyNote(readOnly),
    ...(started.length ? { oldVersion: started[0] } : {}),
  }, null, 2));
}

export function runWaveCtl(argv = process.argv.slice(2), cwd = process.cwd()) {
  const { cmd, flags } = parseArgs(argv);
  if (cmd === 'init') handleInit(cwd, flags);
  else if (cmd === 'review-tier') handleReviewTier(cwd, flags);
  else if (cmd === 'verify') handleVerify(cwd, flags);
  else if (cmd === 'finalize') handleFinalize(cwd, flags);
  else {
    console.error('Usage: node .joycraft/runtime/wave-ctl.mjs <init|review-tier|verify|finalize> --slug <slug> ... (finalize also needs --verdict PASS --receipt <receiptSha256>)');
    process.exitCode = 1;
  }
}

const invoked = (() => { try { return realpathSync(resolve(process.argv[1])); } catch { return null; } })();
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  runWaveCtl();
}
