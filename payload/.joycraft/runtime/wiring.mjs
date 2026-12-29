import { isMainModule } from './main.mjs';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workPaths } from './config.mjs';

// A report-only check that the project's entry files carry Joycraft: Joycraft's
// lines (the managed block), a context map with at least one project row, and (when
// Claude Code is installed) a CLAUDE.md that imports AGENTS.md, unless AGENTS.md
// itself imports CLAUDE.md. It never edits a file; the agent writes the missing
// pieces after talking with the person. `findings` decide the exit code;
// `advice` (areas setup has not mapped yet; at session start, tidy, waiting-question and no-git) never does.
const read = (root, file) => { try { return readFileSync(path.join(root, file), 'utf8'); } catch { return null; } };

// Joycraft's own lines in AGENTS.md: one block between markers, the same for
// every project. This is the one definition. The runtime prints it
// (entry-check.mjs block) and checks it; the agent places it. A release that
// changes Joycraft's lines changes this text and nothing else in the file.
export const managedOpen = '<!-- joycraft:managed -->';
export const managedClose = '<!-- /joycraft:managed -->';
const managedLines = [
  "First action in each session: run `node .joycraft/runtime/update-check.mjs check`. End your next reply with any line it prints; for JSON, follow `.joycraft/references/update.md`.",
  "Search mapped pages first. Unmapped docs are not current truth.",
  "Reread matching Context Map pages after handoff or compaction. Trust code over stated facts; report it. When a rule conflicts with code or what the user just asked, quote its file:line and ask.",
  "Do directly: work that fits one session. Add no Joycraft brief, agent, commit or close unless asked or project rules require it. Keep read-only work read-only.",
  "Before building a feature or changing its approach, read the code and send one concise message: how each number and state users see is worked out, plus any genuine questions with suggested answers. Records repeat, change, move, disappear, lack values: if that changes a visible result, ask once and wait. Fix mapped facts you make stale.",
  "Use `joycraft-entry` for setup, queues, multi-session work, repeated failures, changes to auth, payment, deployment, live data or services. Routing is not permission.",
  "Before the user tries work: start it their way (old version? say so), try their examples, name its limits.",
  "Get the user's yes before changing a live database, deploy or external API you did not create, unless project rules differ."
];
export const managedBlock = [managedOpen, ...managedLines.map(line => `- ${line}`), managedClose].join('\n');

// Pages (backticked .md paths with a folder) that a managed block names outside
// .joycraft/, which Joycraft installs. The block should name none: a project
// keeps its pages where its map says, so any page named here may be missing.
const pageSpans = text => [...text.matchAll(/`([^`\s]+)`/g)].map(match => match[1].split('#')[0])
  .filter(target => target.includes('/') && target.endsWith('.md') && !target.startsWith('.joycraft/'));

/**
 * The pages that the managed block in `text` (an AGENTS.md; by default this
 * version's block) names and the project at `root` does not have, each with its
 * 1-based line in `text`. A guard against a block that names a fixed page.
 */
export function missingBlockPages(root, text = managedBlock) {
  const { range } = managedState(text);
  if (!range) return [];
  const { lines, open, close } = range;
  const missing = [];
  for (let index = open + 1; index < close; index += 1) {
    for (const page of pageSpans(lines[index])) {
      if (!missing.some(item => item.page === page) && !existsSync(path.join(root, page))) missing.push({ page, line: index + 1 });
    }
  }
  return missing;
}
// Joycraft 1.0 to 1.5 wrote its lines with no markers. Its first one always began like this, with the
// command on the same line or the next. An owner's own sentence about update-check does not.
const firstAction = (lines, index) => /^[\s>*+-]*first action in each session: run\b/i.test(lines[index])
  && `${lines[index]} ${lines[index + 1] ?? ''}`.includes('update-check.mjs check');

function claudeInstalled(root, hosts) {
  if (Array.isArray(hosts)) return hosts.includes('claude');
  const text = read(root, '.joycraft/installation.json');
  if (text === null) return false;
  try {
    const manifest = JSON.parse(text);
    const hosts = Array.isArray(manifest?.hosts) ? manifest.hosts : [manifest?.harness];
    return hosts.includes('claude');
  } catch { return false; }
}

const fenceRun = /`{3}|~{3}/;
const markerText = /<!--\s*\/?\s*joycraft[\W_]*managed/i;

// A whole HTML element on one line (`<p align="center"><img src="logo.png"></p>`),
// a void tag or an autolink cannot hide the lines after it.
// The tail alternatives cannot overlap, so the match stays linear on long lines.
const oneLineHtmlShape = /^\s*(<([a-z][\w-]*)\b[^>]*>.*<\/\2>|<(img|br|hr|source|meta|link|input)\b[^>]*\/?>|<[a-z][a-z0-9+.-]*:[^\s<>]*>)(?:<[^>]*>|[^<])*$/i;
// CommonMark: only these names, or a tag alone on its line, start an HTML block. Any other tag with
// text after it (`- <folder>/ is read-only`) is part of its paragraph, so it hides no later line.
const blockTag = /^(?:pre|script|style|textarea|address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|template|tfoot|th|thead|title|tr|track|ul)$/i;

/** Tag names that a line closes and did not open: such a tag can hold the lines between (`<example>`). */
function spanningTags(raw) {
  const names = new Set();
  for (const line of raw) {
    const open = new Map();
    for (const [, slash, tag] of line.matchAll(/<(\/?)([a-z][\w-]*)\b[^<>]*>/gi)) {
      const name = tag.toLowerCase(), count = open.get(name) ?? 0;
      if (!slash) open.set(name, count + 1);
      else if (count) open.set(name, count - 1);
      else names.add(name);
    }
  }
  return names;
}

/**
 * The line that closes a fence indented four or more spaces, or -1. In a list item it is a fence
 * and elsewhere it is indented code. Both end at the same line when every line between keeps the
 * indentation and no line with another indentation could close it.
 */
function deepFenceEnd(raw, index) {
  const open = /^( {4,})(`{3,}|~{3,})(.*)$/.exec(raw[index]);
  if (!open || (open[2][0] === '`' && open[3].includes('`'))) return -1;
  for (let at = index + 1; at < raw.length; at += 1) {
    if (!raw[at].trim()) continue;
    if (!raw[at].startsWith(open[1])) return -1;
    const close = /^(\s*)(`{3,}|~{3,})\s*$/.exec(raw[at]);
    if (close && close[2][0] === open[2][0] && close[2].length >= open[2].length) return close[1] === open[1] ? at : -1;
  }
  return -1;
}

const oneLineHtml = { test: line => !/<(pre|script|style|textarea)\b/i.test(line) && oneLineHtmlShape.test(line) };

function scanProse(text) {
  let fence = null;
  let fenceIndent = null;
  let fenceUncertain = false;
  let fenceBroken = false;
  let uncertainFrom = Infinity;
  let uncertainWhy = null;
  // An HTML block (CommonMark): `end` tells where it stops, `from` where it started.
  let htmlBlock = null;
  const doubt = (index, why) => { if (index < uncertainFrom) { uncertainFrom = index; uncertainWhy = why; } };
  // A file signature is not indentation. Keep physical line numbers for the updater.
  const raw = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const spanning = spanningTags(raw);
  const inHtml = new Set();
  let deepEnd = -1;
  const lines = raw.map((line, index) => {
    if (index <= deepEnd) return '';
    if (htmlBlock) {
      // Readers can disagree on a fence or a marker inside raw HTML: doubt it.
      if (htmlBlock.end === 'blank' && !line.trim()) { htmlBlock = null; return line; }
      inHtml.add(index);
      if (markerText.test(line) || fenceRun.test(line)) doubt(htmlBlock.from, htmlBlock.why);
      if (htmlBlock.end !== 'blank' && htmlBlock.end.test(line)) htmlBlock = null;
      return '';
    }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    // A one-line element hides nothing only when a blank line or the end follows:
    // CommonMark runs an HTML block to the next blank line.
    const loneHtml = oneLineHtml.test(line) && !(raw[index + 1] ?? '').trim();
    if (!fence && !loneHtml && !/^ {0,3}<!--.*-->\s*$/.test(line)) {
      // HTML at the left margin follows CommonMark: a comment or a pre, script, style
      // or textarea element runs to its closing text, other HTML to the next blank line.
      const start = /^ {0,3}<(!--|(pre|script|style|textarea)\b|[a-z][\w-]*|\/[a-z])/i.exec(line);
      if (start) {
        const end = start[1] === '!--' ? /-->/ : start[2] ? new RegExp(`</${start[2]}>`, 'i') : 'blank';
        const why = start[1] === '!--' ? 'an HTML comment that never closes' : 'a block of raw HTML that never closes';
        if (end === 'blank' || !end.test(line.slice(start[0].length))) {
          htmlBlock = { end, from: index, why: end === 'blank' ? 'a block of raw HTML with a code fence or marker in it' : `${why}, or holds a code fence or marker` };
          if (start[1] === '!--' && markerText.test(line)) doubt(index, 'a Joycraft marker inside an HTML comment');
        }
        return start[1] === '!--' ? '' : line;
      }
    }
    if (!fence && uncertainFrom === Infinity) {
      deepEnd = deepFenceEnd(raw, index);
      if (deepEnd !== -1) return '';
    }
    if (!fence) {
      const opens = marker && (marker[0] !== '`' || !line.trimStart().slice(marker.length).includes('`'));
      // For edits, trust only column-one fences with unambiguous info strings.
      // Lists, quotes, indents and raw HTML can change which later lines are
      // examples. Once uncertain, never use another delimiter to resynchronize,
      // except that an indented fence (spaces only before it) closed at exactly its
      // own indentation reads the same either way.
      // Three backticks inside a sentence are never a fence; at a line, list or
      // quote start they may be.
      const inlineOnly = fenceRun.test(line) && !/^[\s>+*\d.)-]*(`{3}|~{3})/.test(line);
      const uncertainFence = fenceRun.test(line) && !inlineOnly && (!opens || !line.startsWith(marker));
      const tag = /^[\s>+*\d.)-]*<([a-z][\w-]*)(?: [^<>]*)?>\s*\S/i.exec(line)?.[1];
      const inlineTag = tag && !blockTag.test(tag) && !spanning.has(tag.toLowerCase()) && !/<!--|<\?|<!\[/.test(line);
      const html = /^[\s>+*\d.)-]*</.test(line) && !inlineTag && !(line.trim().startsWith('<!--') && line.trim().endsWith('-->')) && !loneHtml;
      if ((uncertainFence || html) && index < uncertainFrom) {
        uncertainFrom = index;
        uncertainWhy = uncertainFence ? 'an indented or inline code fence' : 'a line of raw HTML';
        fenceUncertain = Boolean(opens) && /^ {1,3}$/.test(line.slice(0, line.indexOf(marker)));
        fenceBroken = false;
      }
      if (!opens) return line;
      fence = marker;
      fenceIndent = line.slice(0, line.indexOf(marker));
    } else if (marker && marker[0] === fence[0] && marker.length >= fence.length && /^[ \t]*$/.test(line.trimStart().slice(marker.length))) {
      if (fenceUncertain) {
        // Closed at its own indentation: the only uncertainty so far is resolved.
        // A less-indented line inside can end a list item and the fence with it.
        if (!fenceBroken && line.slice(0, line.indexOf(marker)) === fenceIndent) { uncertainFrom = Infinity; uncertainWhy = null; }
        fenceUncertain = false;
      }
      fence = null;
    } else if (fenceUncertain && line.trim() && (!line.startsWith(fenceIndent) || /^\s*(?:`{3,}|~{3,})\s*$/.test(line))) fenceBroken = true;
    return '';
  });
  // Past a doubt a line hidden as fenced may be live text. A reader that only reports takes it as live;
  // a writer uses `lines`.
  const readable = lines.map((line, index) => index >= uncertainFrom && !inHtml.has(index) ? raw[index] : line);
  return { raw, lines, readable, uncertainFrom, uncertainWhy };
}

// Lines outside fenced code, so an example in a fence is not read as the map.
export function proseLines(text) {
  return scanProse(text).lines;
}

export const readableLines = text => scanProse(text).readable;

/** The lines under the context map heading, up to the next heading of the same or a higher level; null when there is none. */
export function contextMap(text) {
  const lines = readableLines(text);
  // Any heading whose text starts with "context map": `## Context Map (read only what you need)`.
  const start = lines.findIndex(line => /^ {0,3}#{1,6}\s+context map\b/i.test(line));
  if (start === -1) return null;
  const level = /^ {0,3}(#+)/.exec(lines[start])[1].length;
  const end = lines.findIndex((line, index) => index > start && (/^ {0,3}(#+)\s/.exec(line)?.[1].length ?? 7) <= level);
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** Reference-link definitions (`[label]: target`) outside code, keyed by lowercased label. */
export function linkDefinitions(lines) {
  const out = new Map();
  for (const line of lines) {
    const match = /^ {0,3}\[([^\]]+)\]:\s+(?:<([^>]+)>|(\S+))/.exec(line);
    const label = match?.[1].trim().toLowerCase();
    if (label && !out.has(label)) out.set(label, match[2] ?? match[3]);
  }
  return out;
}

/**
 * Project-relative targets of a table row: inline links, full and collapsed
 * reference links (`[p][ref]`, `[p][]`) and backticked paths. A leading `/` means
 * the project root.
 */
export function rowTargets(row, definitions = new Map()) {
  const raw = [
    ...[...row.matchAll(/\[[^\]]*\]\((?:<([^>]+)>|([^)\s]+))[^)]*\)/g)].map(match => match[1] ?? match[2]),
    ...[...row.matchAll(/\[([^\]]*)\]\[([^\]]*)\]/g)].map(match => definitions.get((match[2] || match[1]).trim().toLowerCase())).filter(Boolean),
    ...[...row.matchAll(/`([^`\s]+)`/g)].map(match => match[1]).filter(value => value.includes('/') || /\.[a-z0-9]+$/i.test(value)),
  ];
  return raw.map(target => target.split('#')[0])
    .filter(target => target && !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('//'))
    .map(target => target.replace(/^\/+/, ''))
    .filter(Boolean)
    .map(target => path.posix.normalize(target));
}

/**
 * Where Joycraft's lines are in an entry file: `block` (the exact block),
 * `changed` (markers with other text between them, or one marker), `loose`
 * (the older lines with no markers) or `none`. `line` is the 1-based line of
 * the opening marker or of the loose first-action line. A `block` with `doubt` is the
 * exact block below an unclear layout: nothing to write, but it may sit in an example.
 */
export function managedState(text) {
  const { raw, lines, readable, uncertainFrom, uncertainWhy } = scanProse(text ?? '');
  // Inspect physical markers first. A missed fence could hide even a duplicate
  // from the prose scan, and the writer cannot index bare CR line endings.
  // A marker quoted in inline code (`<!-- joycraft:managed -->`) is a mention, not a marker.
  const candidates = raw.flatMap((line, index) => markerText.test(line.replace(/`+[^`]*`+/g, '')) ? [index] : []);
  const ambiguous = (line, reason) => ({ state: 'changed', line, ambiguous: true, reason });
  if (candidates.length && /\r(?!\n)/.test(text)) return ambiguous(candidates[0] + 1, 'the file uses bare carriage-return line endings');
  // One pair holding exactly the current block needs no write, so no doubt can make it unsafe.
  if (candidates.length === 2 && readable[candidates[0]] && readable[candidates[1]] && raw.slice(candidates[0], candidates[1] + 1).map(line => line.trimEnd()).join('\n') === managedBlock) {
    return { state: 'block', line: candidates[0] + 1, range: { open: candidates[0], close: candidates[1], lines: readable },
      ...(candidates[1] < uncertainFrom ? {} : { doubt: `line ${uncertainFrom + 1} has ${uncertainWhy}` }) };
  }
  if (candidates.length && candidates.at(-1) >= uncertainFrom) {
    return ambiguous(candidates[0] + 1, `line ${uncertainFrom + 1} has ${uncertainWhy}, so a marker below it may be an example`);
  }
  const markers = candidates.filter(index => lines[index]);
  if (markers.length) {
    const [open, close] = markers;
    // A replacement cannot cross a fence or another comment, even a damaged
    // boundary. Check the original lines, including those hidden as examples.
    if (markers.length !== 2 || lines[open].trimEnd() !== managedOpen || lines[close].trimEnd() !== managedClose) {
      return ambiguous(open + 1, markers.length !== 2 ? `the file has ${markers.length} Joycraft marker lines, not one pair` : 'a Joycraft marker line has extra text');
    }
    if (raw.slice(open + 1, close).some(line => fenceRun.test(line) || /<!--|-->/.test(line))) {
      return ambiguous(open + 1, 'a code fence or HTML comment sits between the markers');
    }
    const exact = [managedOpen, ...lines.slice(open + 1, close), managedClose].join('\n') === managedBlock;
    return { state: exact ? 'block' : 'changed', line: open + 1, range: { open, close, lines } };
  }
  const loose = lines.findIndex((_, index) => firstAction(lines, index));
  return loose === -1 ? { state: 'none', line: null } : { state: 'loose', line: loose + 1 };
}

const imports = (text, file) => text !== null && readableLines(text).some(line => new RegExp(`^\\s*@(\\./)?${file.replace('.', '\\.')}\\s*$`).test(line));

/** True when AGENTS.md is CLAUDE.md (a symlink) or imports it, so Claude Code reads both without a reciprocal import. */
function agentsDefersToClaude(root, agents) {
  try { if (realpathSync(path.join(root, 'AGENTS.md')) === realpathSync(path.join(root, 'CLAUDE.md'))) return true; } catch { /* either file missing */ }
  return imports(agents, 'CLAUDE.md');
}

/** Items of the `## Not yet mapped` list in the project context page: areas setup has not read yet. */
export function unmappedAreas(text) {
  if (text === null) return [];
  const lines = proseLines(text);
  const start = lines.findIndex(line => /^ {0,3}#{1,6}\s+not yet mapped\b/i.test(line));
  if (start === -1) return [];
  const level = /^ {0,3}(#+)/.exec(lines[start])[1].length;
  const areas = [];
  for (const line of lines.slice(start + 1)) {
    if ((/^ {0,3}(#+)\s/.exec(line)?.[1].length ?? 7) <= level) break;
    const item = /^\s*[-*+]\s+(.+?)\s*$/.exec(line)?.[1];
    if (item) areas.push(item);
  }
  return areas;
}

function contextPage(root) {
  try { return `${workPaths(root).context}/project.md`; } catch { return 'joycraft/context/project.md'; }
}

const outsideJoycraft = target => target !== '.joycraft' && !target.startsWith('.joycraft/') && !target.startsWith('../');

/**
 * What is wrong with Joycraft's block in `text`, the project's AGENTS.md: `{ finding }`, or null for
 * the current block or no Joycraft line. `advice` marks one that needs no change. The wiring check
 * and cleanup.mjs both read it here, so they never disagree on who may edit the file.
 */
export function blockFinding(root, text) {
  const block = managedState(text);
  const command = '`node .joycraft/runtime/entry-check.mjs block`';
  const show = `Show the owner the current block and the output of ${command}, and replace it only on their yes.`;
  const found = (check, detail, fix) => ({ finding: { check, path: 'AGENTS.md', line: block.line, detail, fix } });
  if (block.doubt) return { ...found('managed-block-doubt', `Joycraft's block in AGENTS.md is current, but ${block.doubt}, so the block may be part of an example.`, 'Nothing to change when the block is live text.'), advice: true };
  if (block.state !== 'changed' && block.state !== 'loose') return null;
  let linked = false;
  try { linked = lstatSync(path.join(root, 'AGENTS.md')).isSymbolicLink(); } catch { /* the caller read it */ }
  if (linked) return found('entry-file-linked', "AGENTS.md is a symbolic link, so update leaves Joycraft's lines in it unchanged.", `Do not edit it unattended. ${show}`);
  if (block.state === 'loose') return found('loose-joycraft-lines', "AGENTS.md has Joycraft's lines as loose text, not the marked block, so updates cannot refresh them.", `Replace only those lines with the output of ${command}.`);
  if (block.ambiguous) return found('managed-block-ambiguous', `Update does not change Joycraft's block in AGENTS.md: ${block.reason}.`, `Do not edit the markers unattended. ${show}`);
  return found('managed-block', "Joycraft's block in AGENTS.md differs from this version.", `Replace the block with the output of ${command}.`);
}

/** Report what is missing for the project to be wired up. Reads files only. */
export function checkWiring(root, { hosts } = {}) {
  const findings = [];
  const advice = [];
  const agents = read(root, 'AGENTS.md');
  if (agents === null) {
    findings.push({ check: 'no-agents-md', path: 'AGENTS.md', detail: 'The project has no AGENTS.md, so agents get no Joycraft lines and no context map.', fix: "Ask the agent to set up Joycraft's context map (see .joycraft/references/setup.md)." });
  } else {
    const block = blockFinding(root, agents);
    if (block) (block.advice ? advice : findings).push(block.finding);
    else if (managedState(agents).state === 'none') {
      findings.push({ check: 'no-joycraft-lines', path: 'AGENTS.md', detail: "AGENTS.md has no Joycraft block, so sessions do not start with Joycraft.", fix: 'Put the output of `node .joycraft/runtime/entry-check.mjs block` in AGENTS.md with a targeted edit.' });
    }
    const map = contextMap(agents);
    if (map === null) {
      findings.push({ check: 'no-context-map', path: 'AGENTS.md', detail: 'AGENTS.md has no `## Context Map` heading, so agents cannot find project knowledge.', fix: 'Add a context map table that links project documents, each with a "read when".' });
    } else {
      const rows = map.filter(line => /^\s*\|/.test(line));
      const definitions = linkDefinitions(readableLines(agents));
      if (!rows.some(row => rowTargets(row, definitions).some(outsideJoycraft))) {
        findings.push({ check: 'empty-context-map', path: 'AGENTS.md', detail: 'The context map has no row that points to a project document outside .joycraft/.', fix: 'Add rows for the project documents agents should read, each with a "read when".' });
      }
    }
  }
  if (claudeInstalled(root, hosts)) {
    const claude = read(root, 'CLAUDE.md');
    // An @AGENTS.md line inside a code fence is an example, not an import.
    if (!imports(claude, 'AGENTS.md') && !(claude !== null && agentsDefersToClaude(root, agents))) {
      findings.push({ check: 'no-claude-import', path: 'CLAUDE.md', detail: claude === null ? 'Claude Code is installed, but there is no CLAUDE.md, so Claude Code does not read AGENTS.md.' : 'Claude Code is installed, but CLAUDE.md has no `@AGENTS.md` line, so Claude Code does not read AGENTS.md.', fix: 'Add a line `@AGENTS.md` to CLAUDE.md, creating the file if needed.' });
    }
  }
  const page = contextPage(root);
  const areas = unmappedAreas(read(root, page));
  if (areas.length) {
    advice.push({ check: 'unmapped-areas', path: page, areas, detail: `Setup has not read ${areas.length === 1 ? 'one area' : `${areas.length} areas`} yet: ${areas.join('; ')}.`, fix: 'When a request touches a listed area, map that area first (read it, propose rows, write on yes) and remove it from the list.' });
  }
  return { wired: findings.length === 0, findings, advice };
}

const noGitRule = /^\s*[-*] No Git\b/m;

/** The open brief decisions of features in work, so a new session sees that the user's message can answer one. */
function waitingQuestions(root, { briefDecisionRecords, readLocal }) {
  const { features } = workPaths(root);
  return readdirSync(path.join(root, features), { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(entry => {
    const brief = `${features}/${entry.name}/brief.md`;
    try { return briefDecisionRecords(readLocal(root, brief), brief).filter(record => record?.status === 'open').map(({ id, question }) => ({ brief, id, question })); } catch { return []; }
  });
}

export async function main(argv = process.argv.slice(2)) {
  const index = argv.indexOf('--root');
  if (!(argv.length === 0 || (argv.length === 2 && index === 0))) throw new Error('Usage: wiring.mjs [--root <project>]');
  const root = path.resolve(index === 0 ? argv[1] : '.');
  const result = checkWiring(root);
  // Start advice from the tidy range. Loaded here, so install and doctor stay file-only.
  // Advice is optional: a broken import or tidy run gives the same wiring result with no advice.
  try {
    const { tidyAdvice } = await import('./entry-check.mjs');
    const tidy = tidyAdvice({ root });
    if (tidy) result.advice.push(tidy);
  } catch { /* no tidy advice */ }
  try {
    const questions = waitingQuestions(root, await import('./identity.mjs'));
    if (questions.length) result.advice.unshift({ check: 'waiting-question', path: questions[0].brief, questions, detail: `${questions.length === 1 ? 'A question waits' : `${questions.length} questions wait`} for the user's answer.`,
      fix: "When the user's message answers one, also in other words or outside its options: save the answer in that brief, set the status to clarified and continue that feature with joycraft-implement. Do not start a new feature for it or ask again. When it answers none, go on with the request." });
  } catch { /* no feature folder */ }
  // Git advice: submit and the small-job close need a commit. Advice only, never a finding.
  // A `- No Git` line in AGENTS.md records the user's no, so the advice stops.
  try {
    const { gitState } = await import('./kickoff.mjs');
    if (!noGitRule.test(read(root, 'AGENTS.md') ?? '') && !gitState(root).commit) result.advice.push({ check: 'no-git', path: '.', detail: 'This folder is not a Git repository with a commit, so submit stops and a small job cannot close in one commit.', fix: 'Settle Git once, as step 2 of .joycraft/references/setup.md says.' });
  } catch { /* no Git advice */ }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.wired) process.exitCode = 2;
  return result;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Wiring check stopped: ${error.message}\n`); process.exitCode = 1; });
}
