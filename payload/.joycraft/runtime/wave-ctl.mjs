import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { globToRegExp, readConfig } from './config.mjs';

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
export function selectReviewTier({ reviewConfig, changedFiles = [], securityFlags = [], failCount = 0, forceDeep = false } = {}) {
  const cfg = {
    model: reviewConfig?.model ?? 'auto',
    escalateTo: reviewConfig?.escalateTo ?? 'inherit',
    highRiskPaths: Array.isArray(reviewConfig?.highRiskPaths) ? reviewConfig.highRiskPaths : [],
  };
  if (forceDeep) {
    return { tier: 'deep', agent: 'joycraft-reviewer-deep', model: cfg.escalateTo, reasons: ['explicit-deep-request'] };
  }
  if (cfg.model !== 'auto') {
    return cfg.model === 'flash'
      ? { tier: 'fast', agent: 'joycraft-reviewer', model: 'flash', reasons: ['config-fixed-model'] }
      : { tier: 'deep', agent: 'joycraft-reviewer-deep', model: cfg.model, reasons: ['config-fixed-model'] };
  }
  const customMatchers = cfg.highRiskPaths.map(globToRegExp);
  const reasons = [];
  let pathMatches = 0;
  for (const rel of changedFiles) {
    if (!rel || rel.startsWith('.joycraft/') || rel.startsWith('docs/')) continue;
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
    return { tier: 'deep', agent: 'joycraft-reviewer-deep', model: cfg.escalateTo, reasons };
  }
  return { tier: 'fast', agent: 'joycraft-reviewer', model: 'flash', reasons: ['standard-diff'] };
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
      output: `${err.stdout ?? ''}\n${err.stderr ?? ''}`.trim(),
    };
  }
}

function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=Joycraft', '-c', 'user.email=joycraft@local', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  }).trim();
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
    return git(cwd, ['ls-files'])
      .split(/\r?\n/)
      .filter((f) => f && !f.startsWith('.joycraft/') && !f.startsWith('.agents/') && !f.startsWith('node_modules/') && !f.startsWith('dist/'))
      .slice(0, 120);
  } catch {
    return [];
  }
}

function collectContextSlice(cwd) {
  const slice = [];
  const agents = safeRead(join(cwd, 'AGENTS.md'));
  const seen = new Set();
  if (agents) {
    for (const m of agents.matchAll(/`(docs\/context\/[^`]+\.md)`/g)) {
      const rel = m[1];
      if (seen.has(rel)) continue;
      seen.add(rel);
      const text = safeRead(join(cwd, rel));
      if (text) slice.push({ path: rel, content: text.slice(0, 4000) });
    }
  }
  const ctxDir = join(cwd, 'docs', 'context');
  if (existsSync(ctxDir)) {
    for (const entry of readdirSync(ctxDir)) {
      if (!entry.endsWith('.md')) continue;
      const rel = `docs/context/${entry}`;
      if (seen.has(rel)) continue;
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
    const next = existing ? `${existing.trimEnd()}\n.joycraft/local/\n` : '.joycraft/local/\n';
    writeFileSync(giPath, next);
  }
}

function handleInit(cwd, flags) {
  const slug = String(flags.slug || '').trim();
  if (!slug) throw new Error('wave-ctl init requires --slug <slug>');
  const mode = String(flags.mode || 'direct');
  const title = String(flags.title || slug);
  const modules = typeof flags.modules === 'string'
    ? flags.modules.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  ensureLocalGitignore(cwd);
  const baseSha = git(cwd, ['rev-parse', 'HEAD']);
  const reviewConfig = readConfig(cwd).review;
  const contextSlice = collectContextSlice(cwd);
  const scripts = readPackageScripts(cwd);
  const repoFiles = listRepoFiles(cwd);

  const featureDir = join(cwd, 'docs', 'features', slug);
  mkdirSync(featureDir, { recursive: true });
  const briefPath = join(featureDir, 'brief.md');
  if (!existsSync(briefPath)) {
    writeFileSync(briefPath, [
      `# ${title}`,
      '',
      `- Slug: \`${slug}\``,
      `- Mode: \`${mode}\``,
      ...(modules.length ? [`- Modules: ${modules.map((m) => `\`${m}\``).join(', ')}`] : []),
      `- Base SHA: \`${baseSha}\``,
      '',
    ].join('\n'));
  }

  const localDir = join(cwd, '.joycraft', 'local');
  mkdirSync(localDir, { recursive: true });
  const statePath = join(localDir, `wave-${slug}.json`);
  const state = {
    slug,
    mode,
    title,
    modules,
    baseSha,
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
    briefPath: `docs/features/${slug}/brief.md`,
    contextSlice,
  }, null, 2));
}

function listChangedFiles(cwd, baseSha) {
  const statusRaw = execFileSync('git', ['status', '--porcelain', '-uall'], { cwd, encoding: 'utf8' });
  const changed = new Set();
  try {
    const diffNames = git(cwd, ['diff', '--name-only', baseSha]).split(/\r?\n/).filter(Boolean);
    for (const f of diffNames) changed.add(f);
  } catch {}
  for (const line of statusRaw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = line.slice(3).trim().replace(/^"|"$/g, '');
    const arrow = p.indexOf(' -> ');
    const file = arrow >= 0 ? p.slice(arrow + 4) : p;
    if (file && !file.startsWith('.joycraft/local/')) changed.add(file);
  }
  return {
    statusShort: statusRaw.trim(),
    files: [...changed].sort(),
  };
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

const MUTANT_RULES = [
  {
    id: 'drop-redirect-option',
    match: /\bredirect\s*:\s*['"](?:manual|error)['"]/,
    replace: (src) => src.replace(/\bredirect\s*:\s*['"](?:manual|error)['"]/, "redirect: 'follow'"),
  },
  {
    id: 'suppress-throw-guard',
    match: /throw\s+new\s+\w*Error\([^)]*\)/,
    replace: (src) => src.replace(/throw\s+new\s+\w*Error\([^)]*\)/, '/* mutant suppressed throw */'),
  },
  {
    id: 'break-min-clamp',
    match: /Math\.min\([^)]+\)/,
    replace: (src) => src.replace(/Math\.min\([^)]+\)/, '0 /* mutant clamp */'),
  },
  {
    id: 'bypass-void-guard',
    match: /===\s*['"]void['"]/,
    replace: (src) => src.replace(/===\s*['"]void['"]/, '=== "__never_void__"'),
  },
];

function runFastMutationProbes(cwd, files, testCmd) {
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
    for (const rule of MUTANT_RULES) {
      if (attempted >= 2) break;
      if (!rule.match.test(orig)) continue;
      const mutated = rule.replace(orig);
      if (mutated === orig) continue;

      attempted += 1;
      const tmp = mkdtempSync(join(tmpdir(), 'joycraft-mut-'));
      try {
        cpSync(cwd, tmp, {
          recursive: true,
          filter: (src) =>
            src !== join(cwd, 'node_modules')
            && !src.includes('/node_modules/')
            && !src.endsWith('/.git')
            && !src.includes('/.git/')
            && !src.endsWith('/dist')
            && !src.includes('/dist/')
            && !src.includes('/.joycraft/local'),
        });
        const srcNm = join(cwd, 'node_modules');
        if (existsSync(srcNm) && !existsSync(join(tmp, 'node_modules'))) {
          symlinkSync(realpathSync(srcNm), join(tmp, 'node_modules'), 'dir');
        }
        writeFileSync(join(tmp, rel), mutated);
        const res = runShell(testCmd, tmp, 45_000);
        if (!res.ok) {
          caught += 1;
          details.push({ id: rule.id, file: rel, status: 'caught' });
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

function handleVerify(cwd, flags) {
  const slug = String(flags.slug || '').trim();
  if (!slug) throw new Error('wave-ctl verify requires --slug <slug>');
  const delta = Boolean(flags.delta);

  ensureLocalGitignore(cwd);
  const localDir = join(cwd, '.joycraft', 'local');
  const receiptsDir = join(localDir, 'receipts');
  mkdirSync(receiptsDir, { recursive: true });

  const statePath = join(localDir, `wave-${slug}.json`);
  const state = safeRead(statePath) ? JSON.parse(safeRead(statePath)) : null;
  const baseSha = String(flags.base || state?.baseSha || git(cwd, ['rev-parse', 'HEAD']));

  const scripts = readPackageScripts(cwd);
  const testCmd = String(flags['test-cmd'] || (scripts.test ? 'npm test' : 'npx vitest run'));

  const typecheckRes = scripts.typecheck ? runShell('npm run typecheck', cwd) : { ok: true, output: 'no typecheck script' };
  const buildRes = scripts.build ? runShell('npm run build', cwd) : { ok: true, output: 'no build script' };
  const testRes = runShell(testCmd, cwd);

  const { statusShort, files } = listChangedFiles(cwd, baseSha);
  let diffStat = '';
  let diffBody = '';
  try {
    diffStat = git(cwd, ['diff', '--stat', baseSha]);
    diffBody = git(cwd, ['diff', baseSha]);
  } catch {}

  const untrackedPreviews = [];
  for (const rel of files) {
    const isCodeOrTest = /\.(ts|tsx|js|jsx|mjs|json)$/.test(rel) && !rel.startsWith('dist/') && !rel.startsWith('.joycraft/');
    if (!isCodeOrTest) continue;
    const isTracked = (() => {
      try { execFileSync('git', ['ls-files', '--error-unmatch', rel], { cwd, stdio: 'ignore' }); return true; }
      catch { return false; }
    })();
    if (!isTracked) {
      const content = safeRead(join(cwd, rel));
      if (content !== null) {
        untrackedPreviews.push(`=== NEW FILE: ${rel} ===\n${content}`);
      }
    }
  }

  const combinedPatch = [diffBody, ...untrackedPreviews].filter(Boolean).join('\n\n');
  const diffRel = `.joycraft/local/wave-${slug}-diff.patch`;
  writeFileSync(join(cwd, diffRel), combinedPatch);

  const securityFlags = scanSecurityAndTautology(cwd, files);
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
    testsOk: testRes.ok,
    testSummary,
    typecheckError: typecheckRes.ok ? null : typecheckRes.output.slice(-600),
    buildError: buildRes.ok ? null : buildRes.output.slice(-600),
    testError: testRes.ok ? null : testRes.output.slice(-800),
    securityFlags,
    mutationProbes,
    reviewTier,
    changedFiles: files,
    gitStatusShort: statusShort,
    diffStat,
    diffPath: diffRel,
    diffLines: patchLines.length,
    diffPreview: patchLines.slice(0, 120).join('\n'),
  };

  const receiptSha256 = createHash('sha256').update(JSON.stringify(dossierCore)).digest('hex');
  const receiptRel = `.joycraft/local/receipts/${slug}-verify.json`;
  const receipt = { ...dossierCore, receiptPath: receiptRel, receiptSha256 };
  writeFileSync(join(cwd, receiptRel), `${JSON.stringify(receipt, null, 2)}\n`);

  console.log(JSON.stringify(receipt, null, 2));
}

function handleReviewTier(cwd, flags) {
  const slug = String(flags.slug || '').trim();
  if (!slug) throw new Error('wave-ctl review-tier requires --slug <slug>');

  const localDir = join(cwd, '.joycraft', 'local');
  const statePath = join(localDir, `wave-${slug}.json`);
  const state = safeRead(statePath) ? JSON.parse(safeRead(statePath)) : null;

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
  const { files } = listChangedFiles(cwd, baseSha);
  const tierInfo = selectReviewTier({
    reviewConfig,
    changedFiles: files,
    failCount,
    forceDeep: Boolean(flags.deep),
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
  const slug = String(flags.slug || '').trim();
  const verdict = String(flags.verdict || '').trim().toUpperCase();
  const summary = String(flags.summary || '').trim();
  const message = String(flags.message || `feat(${slug}): finalize verified wave`).trim();
  if (!slug) throw new Error('wave-ctl finalize requires --slug <slug>');
  if (verdict !== 'PASS') throw new Error(`wave-ctl finalize refused: expected --verdict PASS, got "${verdict}"`);

  const receiptPath = join(cwd, '.joycraft', 'local', 'receipts', `${slug}-verify.json`);
  const receiptRaw = safeRead(receiptPath);
  if (!receiptRaw) throw new Error(`Missing verification receipt: ${receiptPath}. Run verify first.`);
  const receipt = JSON.parse(receiptRaw);
  if (!receipt.ok) throw new Error('Cannot finalize: latest verification receipt has ok=false');

  ensureLocalGitignore(cwd);

  const featureBrief = join(cwd, 'docs', 'features', slug, 'brief.md');
  const archiveDir = join(cwd, 'docs', 'archive', slug);
  if (existsSync(featureBrief)) {
    mkdirSync(archiveDir, { recursive: true });
    renameSync(featureBrief, join(archiveDir, 'brief.md'));
    try { rmSync(join(cwd, 'docs', 'features', slug), { recursive: true, force: true }); } catch {}
  }

  if (summary) {
    const ctxPath = join(cwd, 'docs', 'context', 'project.md');
    mkdirSync(dirname(ctxPath), { recursive: true });
    const existing = safeRead(ctxPath) ?? '# Project Context\n';
    if (!existing.includes(slug)) {
      const updated = [
        existing.trimEnd(),
        '',
        `## Recent Change: \`${slug}\``,
        `- ${summary}`,
        `- Verified receipt: \`${receipt.receiptSha256.slice(0, 12)}\``,
        '',
      ].join('\n');
      writeFileSync(ctxPath, updated);
    }
  }

  git(cwd, ['add', '-A']);
  const statusAfterAdd = git(cwd, ['status', '--porcelain']);
  let commitSha = git(cwd, ['rev-parse', 'HEAD']);
  if (statusAfterAdd) {
    git(cwd, [
      'commit',
      '-q',
      '-m', message,
      '-m', `Joycraft-Wave: ${slug}`,
      '-m', `Joycraft-Receipt: ${receipt.receiptSha256}`,
    ]);
    commitSha = git(cwd, ['rev-parse', 'HEAD']);
  }

  console.log(JSON.stringify({
    ok: true,
    slug,
    commitSha,
    receiptSha256: receipt.receiptSha256,
    archivedBrief: `docs/archive/${slug}/brief.md`,
  }, null, 2));
}

export function runWaveCtl(argv = process.argv.slice(2), cwd = process.cwd()) {
  const { cmd, flags } = parseArgs(argv);
  if (cmd === 'init') handleInit(cwd, flags);
  else if (cmd === 'review-tier') handleReviewTier(cwd, flags);
  else if (cmd === 'verify') handleVerify(cwd, flags);
  else if (cmd === 'finalize') handleFinalize(cwd, flags);
  else {
    console.error('Usage: node .joycraft/runtime/wave-ctl.mjs <init|review-tier|verify|finalize> --slug <slug> ...');
    process.exitCode = 1;
  }
}

const invoked = (() => { try { return realpathSync(resolve(process.argv[1])); } catch { return null; } })();
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  runWaveCtl();
}
