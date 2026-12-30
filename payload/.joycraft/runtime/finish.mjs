#!/usr/bin/env node
// Deterministic Finish Receipt, Diff-Hazard Auditor, and Non-Destructive Auto-Memory Scanner.
// Zero dependencies (Node.js 22+ built-ins only). Adds 0 words to skill word caps.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const RECEIPT_REL = '.joycraft/local/finish-receipt.json';

function tryGit(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
}

/** Deterministic SHA-256 fingerprint over all tracked + untracked non-ignored files (read-only). */
export function computeWorktreeHash(root) {
  const absRoot = path.resolve(root);
  const hash = createHash('sha256');
  const rawList = tryGit(absRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  let files = [];
  if (rawList !== null) {
    files = [...new Set(rawList.split('\0').filter(Boolean))]
      .filter(f => !f.startsWith('.joycraft/local/'))
      .sort();
  } else {
    // Non-git fallback: walk skipping node_modules, target, .git, .joycraft/local
    const walk = (dir) => {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (['.git', 'node_modules', 'target', 'dist'].includes(ent.name)) continue;
        const full = path.join(dir, ent.name);
        const rel = path.relative(absRoot, full).split(path.sep).join('/');
        if (rel.startsWith('.joycraft/local')) continue;
        if (ent.isDirectory()) walk(full);
        else if (ent.isFile()) files.push(rel);
      }
    };
    walk(absRoot);
    files.sort();
  }
  for (const rel of files) {
    const full = path.join(absRoot, rel);
    hash.update(`F:${rel}\0`);
    try {
      const st = statSync(full);
      if (st.isFile()) {
        hash.update(readFileSync(full));
      } else {
        hash.update('NONFILE');
      }
    } catch {
      hash.update('DELETED');
    }
    hash.update('\0');
  }
  return { treeSha256: hash.digest('hex'), fileCount: files.length };
}

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:\.(?:test|spec)\.[A-Za-z0-9]+|_test\.(?:go|rs|py)|Test\.[A-Za-z]+)$/;
const SKIP_ADD_RE = /\b(?:it|test|describe|suite)\.(?:skip|only)\s*\(|\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|#\[ignore(?:\s*=|\])|@pytest\.mark\.skip|@unittest\.skip|t\.Skip\(/;
const ASSERT_LINE_RE = /\b(?:expect\s*\(|assert(?:\.\w+)?\s*\(|assert_eq!|assert_ne!|assert!|should\.)/;
const TIMEOUT_NUM_RE = /(?:timeout(?:Ms)?|waitForTimeout|setTimeout|poll(?:ing)?(?:Ms|Interval)?)\s*[:=(,]\s*(\d+)\b/i;
const TIMEOUT_UNIT_RE = /\b(\d+)\s*(ms|s|sec|seconds)\b/i;
const EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*)?\s*\}/;

function parseTimeoutMs(line) {
  const m1 = TIMEOUT_NUM_RE.exec(line);
  if (m1) return Number(m1[1]);
  const m2 = TIMEOUT_UNIT_RE.exec(line);
  if (m2) {
    const val = Number(m2[1]);
    return m2[2].toLowerCase() === 'ms' ? val : val * 1000;
  }
  return null;
}

/**
 * High-precision diff-hazard auditor over a unified diff string.
 * Targets 4 universal production failure classes:
 *   1. SKIPPED_TEST: newly added .skip / .only / #[ignore] / xit
 *   2. WEAKENED_OR_DELETED_TEST: assertions/test cases removed without replacement,
 *      or numeric/boolean literal expectation weakened in an existing test assertion
 *   3. INFLATED_TIMEOUT: timeout/poll literal increased >= 2x
 *   4. EMPTY_CATCH: newly added empty catch {} error-swallowing block
 */
export function auditDiffText(diffText) {
  const hazards = [];
  if (!diffText || !diffText.trim()) return hazards;

  // Split by file sections
  const sections = diffText.split(/^diff --git /m).slice(1);
  for (const sec of sections) {
    const firstLine = sec.split('\n', 1)[0] || '';
    const mPath = / b\/(.+)$/.exec(firstLine);
    const filePath = mPath ? mPath[1].trim() : 'unknown';
    const isTestFile = TEST_FILE_RE.test(filePath);

    // Process each hunk independently for precision
    const hunks = sec.split(/^@@ [^\n]* @@[^\n]*\n/m).slice(1);
    hunks.forEach((hunk, hunkIdx) => {
      const removed = [];
      const added = [];
      for (const line of hunk.split('\n')) {
        if (line.startsWith('---') || line.startsWith('+++')) continue;
        if (line.startsWith('-')) removed.push(line.slice(1));
        else if (line.startsWith('+')) added.push(line.slice(1));
      }

      const hid = (kind) => `${kind}:${filePath}#h${hunkIdx + 1}`;

      // 1. SKIPPED_TEST
      if (isTestFile) {
        const addedSkips = added.filter(l => SKIP_ADD_RE.test(l));
        const removedSkips = removed.filter(l => SKIP_ADD_RE.test(l));
        if (addedSkips.length > removedSkips.length) {
          hazards.push({
            id: hid('SKIPPED_TEST'),
            kind: 'SKIPPED_TEST',
            file: filePath,
            detail: `Added skipped/focused test marker: ${addedSkips[0].trim().slice(0, 120)}`,
          });
        }
      }

      // 2. WEAKENED_OR_DELETED_TEST (high precision: only in test files!)
      if (isTestFile) {
        const remAsserts = removed.filter(l => ASSERT_LINE_RE.test(l));
        const addAsserts = added.filter(l => ASSERT_LINE_RE.test(l));
        // (a) Net deletion of test assertions (removed assertions > added assertions)
        if (remAsserts.length > addAsserts.length && remAsserts.length >= 1) {
          hazards.push({
            id: hid('WEAKENED_OR_DELETED_TEST'),
            kind: 'WEAKENED_OR_DELETED_TEST',
            file: filePath,
            detail: `Removed ${remAsserts.length} assertion(s) while adding ${addAsserts.length} (e.g. "${remAsserts[0].trim().slice(0, 100)}")`,
          });
        } else if (remAsserts.length > 0 && addAsserts.length === remAsserts.length) {
          // (b) Check for fake-green assertion weakening: same assertion structure with changed expected literal (e.g. 0 -> 120, false -> true, strict -> toBeTruthy/toBeDefined)
          for (let i = 0; i < remAsserts.length; i++) {
            const r = remAsserts[i].trim();
            const a = addAsserts[i].trim();
            if (r === a) continue;
            const weakenedMatcher =
              (/\.(?:toBe|toEqual|toStrictEqual|equal|strictEqual)\s*\(/.test(r) && /\.(?:toBeTruthy|toBeDefined|toMatch|ok)\s*\(/.test(a)) ||
              (/strictEqual|deepStrictEqual/.test(r) && !/strictEqual|deepStrictEqual/.test(a));
            const rNums = r.match(/-?\d+(?:\.\d+)?/g) || [];
            const aNums = a.match(/-?\d+(?:\.\d+)?/g) || [];
            const expectedNumChanged =
              rNums.length > 0 &&
              rNums.length === aNums.length &&
              rNums.join(',') !== aNums.join(',') &&
              r.replace(/-?\d+(?:\.\d+)?/g, '#') === a.replace(/-?\d+(?:\.\d+)?/g, '#');
            if (weakenedMatcher || expectedNumChanged) {
              hazards.push({
                id: hid('WEAKENED_OR_DELETED_TEST'),
                kind: 'WEAKENED_OR_DELETED_TEST',
                file: filePath,
                detail: `Changed existing assertion expectation: "${r.slice(0, 80)}" -> "${a.slice(0, 80)}"`,
              });
              break;
            }
          }
        }
      }

      // 3. INFLATED_TIMEOUT (>= 2x increase in timeout/polling value)
      const remTimeouts = removed.map(parseTimeoutMs).filter(v => v !== null && v > 0);
      const addTimeouts = added.map(parseTimeoutMs).filter(v => v !== null && v > 0);
      if (remTimeouts.length > 0 && addTimeouts.length > 0) {
        const maxRem = Math.max(...remTimeouts);
        const maxAdd = Math.max(...addTimeouts);
        if (maxAdd >= maxRem * 2 && maxAdd >= 1000) {
          hazards.push({
            id: hid('INFLATED_TIMEOUT'),
            kind: 'INFLATED_TIMEOUT',
            file: filePath,
            detail: `Timeout/polling value inflated >= 2x (${maxRem} -> ${maxAdd})`,
          });
        }
      }

      // 4. EMPTY_CATCH (newly added empty catch block swallowing errors)
      const addedBlock = added.join('\n');
      const removedBlock = removed.join('\n');
      if (EMPTY_CATCH_RE.test(addedBlock) && !EMPTY_CATCH_RE.test(removedBlock)) {
        // Ignore explicit intentional comment like `/* ignore */` or `/* optional */`
        const hasIntentionalComment = /catch\s*(?:\([^)]*\))?\s*\{\s*\/\*[^*]+\*\/\s*\}/.test(addedBlock);
        if (!hasIntentionalComment) {
          hazards.push({
            id: hid('EMPTY_CATCH'),
            kind: 'EMPTY_CATCH',
            file: filePath,
            detail: `Added empty catch block swallowing errors in ${filePath}`,
          });
        }
      }
    });
  }
  return hazards;
}

export function auditRepoHazards(root) {
  const diffText = tryGit(path.resolve(root), ['diff', 'HEAD', '--unified=3']) || '';
  return auditDiffText(diffText);
}

export function loadReceipt(root) {
  const p = path.join(path.resolve(root), RECEIPT_REL);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export function saveReceipt(root, data) {
  const localDir = path.join(path.resolve(root), '.joycraft', 'local');
  mkdirSync(localDir, { recursive: true });
  const gi = path.join(localDir, '.gitignore');
  if (!existsSync(gi)) writeFileSync(gi, '*\n', 'utf8');
  writeFileSync(path.join(path.resolve(root), RECEIPT_REL), JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export function runFinishCheck({ root = process.cwd(), cmd = null, acks = {} } = {}) {
  const absRoot = path.resolve(root);
  const { treeSha256, fileCount } = computeWorktreeHash(absRoot);
  const existing = loadReceipt(absRoot);
  const mergedAcks = { ...(existing?.acks || {}), ...acks };

  let commandResult = existing?.command || null;
  if (cmd) {
    const t0 = Date.now();
    const res = spawnSync(cmd, { cwd: absRoot, shell: true, encoding: 'utf8', timeout: 300_000, maxBuffer: 32 * 1024 * 1024 });
    const elapsedMs = Date.now() - t0;
    const tail = `${res.stdout || ''}\n${res.stderr || ''}`.trim().split('\n').slice(-12).join('\n');
    commandResult = {
      cmd,
      exitCode: res.status ?? (res.error ? 1 : 0),
      timedOut: Boolean(res.error && res.error.code === 'ETIMEDOUT'),
      elapsedMs,
      outputTail: tail,
      ranAt: new Date().toISOString(),
      treeSha256,
    };
  }

  const hazards = auditRepoHazards(absRoot).map(h => ({
    ...h,
    acked: Boolean(mergedAcks[h.id]),
    ackReason: mergedAcks[h.id] || null,
  }));
  const unackedHazards = hazards.filter(h => !h.acked);
  const fresh = Boolean(commandResult && commandResult.treeSha256 === treeSha256);
  const passed = Boolean(fresh && commandResult.exitCode === 0 && !commandResult.timedOut);

  const receipt = {
    schemaVersion: 1,
    recordedAt: new Date().toISOString(),
    treeSha256,
    fileCount,
    fresh,
    passed,
    command: commandResult,
    hazards,
    unackedHazardCount: unackedHazards.length,
    acks: mergedAcks,
  };
  saveReceipt(absRoot, receipt);
  return receipt;
}

const PRIVACY_PATTERNS = [
  ['TOKEN_OR_SECRET', /(?:sk-ant-|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{20,})/],
  ['EMAIL_OR_PII', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ['LOCAL_ABS_PATH', /(?:\/Users\/[^/\s]+|\/home\/[^/\s]+|C:\\Users\\[^\\\s]+)/],
  ['PERSONAL_OR_BILLING', /\b(?:billing|invoice|salary|health|medical|credit\s+card|password)\b/i],
];

/**
 * Strictly read-only, non-destructive auto-memory auditor.
 * Inspects BOTH repo-scoped AND parent-directory Claude auto-memory folders,
 * flags privacy/scope traps, and prints opt-in project-local disablement instructions.
 */
export function auditAutoMemory({ root = process.cwd(), claudeProjectsDir = path.join(os.homedir(), '.claude', 'projects') } = {}) {
  const absRoot = path.resolve(root);
  const dirsToCheck = [];
  let cur = absRoot;
  for (let depth = 0; depth < 6; depth++) {
    const slug = cur.replace(/[^A-Za-z0-9]/g, '-');
    const memDir = path.join(claudeProjectsDir, slug, 'memory');
    dirsToCheck.push({ scope: depth === 0 ? 'repo' : `parent-${depth}`, projectPath: cur, memDir });
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  const foundDirs = [];
  let totalFiles = 0;
  let totalWords = 0;
  const privacyFlags = [];

  for (const item of dirsToCheck) {
    if (!existsSync(item.memDir)) continue;
    let entries = [];
    try {
      entries = readdirSync(item.memDir).filter(f => f.endsWith('.md')).sort();
    } catch {
      continue;
    }
    if (!entries.length) continue;
    let dirWords = 0;
    for (const fn of entries) {
      const fp = path.join(item.memDir, fn);
      let txt = '';
      try { txt = readFileSync(fp, 'utf8'); } catch { continue; }
      const words = txt.split(/\s+/).filter(Boolean).length;
      dirWords += words;
      totalFiles += 1;
      totalWords += words;
      for (const [tag, pat] of PRIVACY_PATTERNS) {
        if (pat.test(txt)) {
          privacyFlags.push({ scope: item.scope, file: fn, flag: tag });
        }
      }
    }
    foundDirs.push({ scope: item.scope, files: entries.length, words: dirWords });
  }

  return {
    readOnly: true,
    filesModified: 0,
    totalFiles,
    totalWords,
    scannedScopes: foundDirs,
    privacyTrapCount: privacyFlags.length,
    privacyFlags: privacyFlags.slice(0, 25),
    optInDisableSnippet: {
      targetFile: '.claude/settings.local.json',
      patch: { autoMemoryEnabled: false },
      undo: 'Remove "autoMemoryEnabled": false from .claude/settings.local.json (user memory files are untouched).',
    },
  };
}

export function main(argv = process.argv.slice(2)) {
  const sub = argv[0] || 'status';
  let root = '.';
  let cmd = null;
  const acks = {};
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) root = argv[++i];
    else if (argv[i] === '--cmd' && argv[i + 1]) cmd = argv[++i];
    else if (argv[i] === '--ack' && argv[i + 1]) {
      const pair = argv[++i];
      const eq = pair.indexOf('=');
      if (eq > 0) acks[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
  }

  if (sub === 'memory') {
    const report = auditAutoMemory({ root });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report;
  }

  if (sub === 'check' || sub === 'status') {
    const receipt = runFinishCheck({ root, cmd: sub === 'check' ? cmd : null, acks });
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
    if (sub === 'check' && cmd && !receipt.passed) process.exitCode = 1;
    else if (sub === 'check' && receipt.unackedHazardCount > 0) process.exitCode = 2;
    return receipt;
  }

  process.stderr.write('Usage: finish.mjs [check --cmd "<command>" [--ack <id>=<reason>] | status | memory] [--root <dir>]\n');
  process.exitCode = 1;
  return null;
}

const invoked = (() => { try { return realpathSync(process.argv[1]); } catch { return null; } })();
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main();
}
