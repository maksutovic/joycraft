#!/usr/bin/env node
import { isMainModule } from './main.mjs';
// Only a beta installs this script. It keeps the problems met with the beta in
// .joycraft/local/beta-notes.jsonl, which Git ignores. It sends nothing.
import { execFileSync } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { redact } from './redact.mjs';
import { sharedRoot } from './update-check.mjs';

const file = 'beta-notes.jsonl';

/** One folder for a repository and its linked worktrees, so a removed worktree takes no note with it. */
export const folder = root => join(sharedRoot(root), '.joycraft', 'local');

/** Every note, oldest first. A line that is not a note is left out. */
export function readNotes(root) {
  let text;
  try { text = readFileSync(join(folder(root), file), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap(line => {
    try { const note = JSON.parse(line); return typeof note?.text === 'string' && typeof note.at === 'string' ? [{ version: 'unknown', ...note }] : []; } catch { return []; }
  });
}

export function addNote(root, text, now = new Date()) {
  const said = redact(String(text ?? '')).trim();
  if (!said) throw new Error('A note needs text: what happened, and what you expected');
  const base = folder(root);
  mkdirSync(base, { recursive: true });
  const target = join(base, file);
  if (lstatSync(base).isSymbolicLink() || lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${target} is a symbolic link`);
  let version = 'unknown', branch;
  try { version = JSON.parse(readFileSync(join(root, '.joycraft/installation.json'), 'utf8')).joycraft ?? version; } catch { /* the note still counts */ }
  try { branch = execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined; } catch { /* not a Git project */ }
  const note = { at: now.toISOString(), version, ...(branch ? { branch } : {}), text: said };
  appendFileSync(target, `${JSON.stringify(note)}\n`);
  return note;
}

function main([command, ...rest], root = process.cwd()) {
  if (command === 'note' && !rest[0]?.startsWith('--')) { addNote(root, rest.join(' ')); console.log(`Noted. This project has ${readNotes(root).length} beta note(s).`); return; }
  if (command === 'list' && !rest.length) { console.log(readNotes(root).map(note => `${note.at.slice(0, 10)} ${note.version}: ${note.text}`).join('\n') || 'No beta notes.'); return; }
  throw new Error('Use note "<what happened, and what you expected>" or list');
}

if (isMainModule(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(`Beta notes: ${error.message}`); process.exitCode = 1; }
}
