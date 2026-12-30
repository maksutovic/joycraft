import { isMainModule } from '../main.mjs';
import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { answerBrief, loadArtifact, openBriefs, openOnPage, openQuestions, persistResponses, readProjectFile, replaceBrief, writeArtifact } from './model.mjs';
import { renderArtifact } from './render.mjs';
import { startArtifact } from './server.mjs';
import { artifactPages, briefQuestionStyle, effectiveQuestionStyle, parseQuestionStyle, projectQuestionStyle, setArtifactColors, setArtifactPages, setArtifactTheme, setQuestionStyle, withBriefQuestionStyle } from './preferences.mjs';

const usage = 'Use serve [--brief <path> [--view <path>]] [--doc <file.md>]... [--theme light|dark] [--port <n>] [--force-serve] [--json] [--wait], open [--brief <path>], answer --brief <path> [--change] < answers.json, build [--brief <path> [--view <path>]] [--doc <file.md>]... --out <path> --mode claude|portable [--theme light|dark], import --brief <path> [--view <path>] --responses <path> [--apply], theme --set light|dark, pages [--set claude|local], colors --set <colors.json> | --reset, or questions [--brief <path>] [--set pacing=one-at-a-time|page,surface=chat|artifact | --clear]';

/** The signal that no person can open a local page in this run (a one-shot `claude -p`, `codex exec` or CI), or null. */
export function headlessSignal(env = process.env) {
  if (env.JOYCRAFT_HEADLESS === '1') return 'JOYCRAFT_HEADLESS=1';
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '0') return 'CLAUDE_CODE_SESSION_ATTENDED=0';
  if (env.CODEX_CI === '1') return 'CODEX_CI=1';
  if (env.CI && !['0', 'false'].includes(env.CI.toLowerCase())) return 'CI';
  return null;
}

/** A free page path under .joycraft/local/artifacts/ named for the brief's feature folder or the first document. */
function headlessPagePath(root, options) {
  const source = options.brief ? basename(dirname(options.brief)) : basename(options.docs[0]).replace(/\.[^.]*$/, '');
  const name = (source.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'page');
  const candidate = n => `.joycraft/local/artifacts/${name}${n > 1 ? `-${n}` : ''}.html`;
  let n = 1;
  while (existsSync(resolve(root, candidate(n)))) n += 1;
  return candidate(n);
}

export async function main(argv, root = process.cwd(), env = process.env) {
  if (argv.some(arg => arg === '--help' || arg === '-h')) { console.log(`Usage: node .joycraft/runtime/artifacts/cli.mjs <command>\n${usage}\nserve options: --port <n> listens on that 127.0.0.1 port (default: a free one). --force-serve serves even when the run looks headless (CI, JOYCRAFT_HEADLESS=1, CLAUDE_CODE_SESSION_ATTENDED=0, CODEX_CI=1); a UI host that shows the page uses it. --json prints one JSON line at start: {"url","port"} when it serves, {"file"} when it wrote a page file instead. --wait ends when the page has no open question left, so an agent that runs it in the background goes on then.\nopen prints the open questions of every feature brief. answer saves {"revision","answers":[{"id","answer","note"}]} from stdin; --change also replaces an answer marked "change": true, and only the person's own screen passes it.`); return { help: true }; }
  const [command, ...args] = argv;
  const flags = command === 'serve' ? ['--brief', '--view', '--doc', '--theme', '--port', '--force-serve', '--json', '--wait'] : command === 'open' ? ['--brief'] : command === 'answer' ? ['--brief', '--change'] : command === 'build' ? ['--brief', '--view', '--doc', '--out', '--mode', '--theme'] : command === 'import' ? ['--brief', '--view', '--responses', '--apply'] : command === 'theme' ? ['--set'] : command === 'pages' ? ['--set'] : command === 'colors' ? ['--set', '--reset'] : command === 'questions' ? ['--brief', '--set', '--clear'] : [];
  if (!flags.length) throw new Error(usage);
  const values = {};
  // --doc repeats: each Markdown file is one document on the page, in the order given.
  const docs = [];
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (!flags.includes(flag) || Object.hasOwn(values, flag)) throw new Error(`Unknown or repeated argument: ${flag}`);
    if (['--apply', '--reset', '--clear', '--force-serve', '--json', '--wait', '--change'].includes(flag)) values[flag] = true;
    else {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing value for ${flag}`);
      if (flag === '--doc') docs.push(args[++i]);
      else values[flag] = args[++i];
    }
  }
  if (command === 'theme') {
    if (!values['--set']) throw new Error('Theme needs --set light|dark');
    const preferences = await setArtifactTheme(root, values['--set']);
    console.log(JSON.stringify({ path: '.joycraft/preferences.json', theme: preferences.artifacts.theme }, null, 2));
    return preferences;
  }
  if (command === 'pages') {
    // Where a page shows: claude (a published artifact, the default in Claude Code) or local (the default elsewhere).
    if (values['--set']) await setArtifactPages(root, values['--set']);
    const pages = await artifactPages(root, env);
    console.log(JSON.stringify(pages, null, 2));
    return pages;
  }
  if (command === 'questions') {
    // With --brief, --set and --clear change only that feature; without it, --set changes the project default.
    const briefPath = values['--brief'];
    if (values['--set'] && values['--clear']) throw new Error('Use --set or --clear, not both');
    if (values['--clear'] && !briefPath) throw new Error('--clear needs --brief: it removes a feature\'s own question style');
    const change = values['--set'] ? parseQuestionStyle(values['--set']) : values['--clear'] ? null : undefined;
    // Read the project default first: a bad stored preference must stop the command before any write.
    const project = await projectQuestionStyle(root);
    let brief;
    if (briefPath) {
      const text = (await readProjectFile(root, briefPath)).toString('utf8');
      brief = briefQuestionStyle(text);
      if (change !== undefined) {
        const updated = withBriefQuestionStyle(text, change);
        // Check the new text before the write: a failed command must leave the brief as it was.
        brief = briefQuestionStyle(updated);
        if (JSON.stringify(brief ?? null) !== JSON.stringify(change === null ? null : { ...(briefQuestionStyle(text) ?? {}), ...change })) throw new Error('Could not write question-style: safely; the brief is unchanged');
        await replaceBrief(root, briefPath, text, updated);
      }
    } else if (change) await setQuestionStyle(root, change);
    const style = effectiveQuestionStyle({ project: change && !briefPath ? await projectQuestionStyle(root) : project, brief });
    console.log(JSON.stringify(style, null, 2));
    return style;
  }
  if (command === 'colors') {
    if (!values['--set'] === !values['--reset']) throw new Error('Colors needs --set <colors.json> or --reset');
    let colors = null;
    if (values['--set']) {
      try { colors = JSON.parse((await readProjectFile(root, values['--set'])).toString('utf8')); }
      catch (error) { throw new Error(`Could not read colors: ${error.message}`); }
    }
    const preferences = await setArtifactColors(root, colors);
    console.log(JSON.stringify({ path: '.joycraft/preferences.json', colors: preferences.artifacts.colors ?? 'kit defaults' }, null, 2));
    return preferences;
  }
  if (command === 'open') {
    const found = values['--brief'] ? { briefs: [await openQuestions(root, values['--brief'])], problems: [] } : await openBriefs(root);
    console.log(JSON.stringify(found, null, 2));
    return found;
  }
  if (command === 'answer') {
    if (!values['--brief']) throw new Error('Supply --brief as a path relative to the project root');
    let request, text = '';
    for await (const part of process.stdin) text += part;
    try { request = JSON.parse(text); } catch { throw new Error('answer reads one JSON object on stdin: {"revision", "answers": [{"id", "answer", "note"}]}'); }
    if (!request?.revision || !Array.isArray(request.answers)) throw new Error('answer needs the "revision" that open printed and a list of "answers"');
    const left = await answerBrief({ root, brief: values['--brief'], request, allowChange: values['--change'] === true });
    console.log(JSON.stringify({ saved: request.answers.map(answer => answer.id), ...left }, null, 2));
    return left;
  }
  if (!values['--brief'] && !docs.length) throw new Error(command === 'import' ? 'Supply --brief as a path relative to the project root' : 'Supply --brief or --doc as a path relative to the project root');
  const options = { root, brief: values['--brief'], view: values['--view'], theme: values['--theme'], ...(docs.length ? { docs } : {}) };
  // An image that is not a plain project image file shows as text: name it, so the author can correct the path.
  const imagesNotShown = model => (model.documents ?? []).flatMap(document => document.imagesNotShown ?? []);
  if (command === 'serve') {
    const json = values['--json'] === true, wait = values['--wait'] === true;
    if (wait && !options.brief) throw new Error('--wait needs --brief: a page of documents has no question to wait for');
    let port = 0;
    if (values['--port'] !== undefined) {
      port = Number(values['--port']);
      if (!/^\d+$/.test(values['--port']) || port > 65535) throw new Error('--port needs a whole number from 0 to 65535');
    }
    // A served page dies with a one-shot session: write the page file instead and print its path.
    // --force-serve is for a UI host (an IDE panel) that shows the page itself, whatever its environment says.
    const signal = values['--force-serve'] ? null : headlessSignal(env);
    if (signal) {
      const { model } = await loadArtifact({ ...options, mode: 'portable' });
      const html = await renderArtifact(model);
      let out, path;
      // Another run can take the free name first: then use the next one.
      while (!path) {
        out = headlessPagePath(root, options);
        try { path = await writeArtifact({ root, path: out, html }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      if (json) console.log(JSON.stringify({ file: out }));
      else console.log(`No person can open a local page in this run (${signal}), so nothing was served. Page file: ${out}\nGive this path in your final message, never a localhost link.${options.brief ? ` Answers come back with: import --brief ${options.brief} --responses <file>.` : ''}`);
      return { headless: signal, path, out };
    }
    const before = wait ? (await loadArtifact(options)).model : null;
    if (wait && !openOnPage(before).length) {
      console.log(json ? JSON.stringify({ brief: options.brief, answered: [] }) : `No open question on this page: ${options.brief}`);
      return { answered: [] };
    }
    const server = await startArtifact({ ...options, wait, port });
    // The end of this command wakes the agent. It names the brief and the questions, never an answer.
    const untilAnswered = async () => {
      if (!wait) return server;
      let model;
      try { model = await server.answered(); } finally { server.server.closeAllConnections(); await server.close(); }
      // Only what was answered during the wait: a question can also be discarded, moved to later or added meanwhile.
      const mark = question => question && JSON.stringify([question.status, question.answer, question.note ?? '']);
      const answered = model.questions.filter(question => question.status === 'clarified' && mark(question) !== mark(before.questions.find(old => old.id === question.id))).map(question => question.id);
      console.log(json ? JSON.stringify({ brief: options.brief, answered }) : `${answered.length ? `Answers saved in ${options.brief}: ${answered.join(', ')}.` : `No open question is left on this page of ${options.brief}, and none was answered.`} Read the brief again and go on.`);
      return { answered };
    };
    if (json) {
      console.log(JSON.stringify({ url: server.url, port: server.server.address().port }));
      return untilAnswered();
    }
    const notShown = imagesNotShown((await loadArtifact(options)).model);
    console.log(`Artifact: ${server.url}\n${notShown.length ? `Images shown as text (not a PNG, JPEG, WebP or GIF file in the project, or too large): ${notShown.join(', ')}\n` : ''}${options.brief ? `Answers save directly to ${options.brief}.` : 'This page is read-only: it shows the documents as they are now.'} Stop with Ctrl-C.`);
    return untilAnswered();
  }
  if (command === 'build') {
    if (!values['--out'] || !['claude', 'portable'].includes(values['--mode'])) throw new Error('Build needs --out <project-relative-path> and --mode claude|portable');
    const { model } = await loadArtifact({ ...options, mode: values['--mode'] });
    const path = await writeArtifact({ root, path: values['--out'], html: await renderArtifact(model) });
    console.log(JSON.stringify({ path, mode: model.mode, source: model.source, ...(docs.length ? { documents: docs } : {}), ...(imagesNotShown(model).length ? { imagesNotShown: imagesNotShown(model) } : {}), instruction: model.mode === 'claude' ? 'Use the available Claude host artifact tools to create or update an HTML artifact from these bytes. This command has not published or uploaded it.' : model.source ? 'Open the HTML, fill answers, then export responses for import. This file cannot update the brief by itself.' : 'Open the HTML. It is a read-only copy of the documents as they were at this build.' }, null, 2));
    return { path, model };
  }
  if (!values['--responses']) throw new Error('Import needs --responses <project-relative-path>');
  let envelope;
  try { envelope = JSON.parse((await readProjectFile(root, values['--responses'])).toString('utf8')); }
  catch (error) { throw new Error(`Could not read responses: ${error.message}`); }
  const result = await persistResponses({ ...options, envelope, apply: values['--apply'] === true });
  console.log(JSON.stringify(result, null, 2));
  return result;
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(`Artifact stopped: ${error.message}`); process.exitCode = 1; });
}
