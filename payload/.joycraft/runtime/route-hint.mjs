import { readFileSync } from 'node:fs';
import { isMainModule } from './main.mjs';

// The prompt hook (Claude Code and Codex: UserPromptSubmit). When a prompt names
// a risky area, it adds one line of context that names the joycraft-entry skill.
// It never blocks a prompt, prints nothing on no match, makes no network call,
// writes no file and logs nothing. Tune the areas here: each area is a name and
// the terms that select it (regular expression source, matched as whole words,
// any case).
export const areas = [
  ['auth', ['auth', 'authentication', 'authori[sz]ation', 'oauth', 'sso', 'log ?in', 'log ?out', 'sign[- ]?in', 'sign[- ]?up', 'passwords?', 'jwt', 'api keys?', '(?:login|user) sessions?', 'session (?:cookie|token|expiry|timeout)s?', 'revoke', 'token revocation']],
  ['payments', ['payments?', 'stripe', 'checkout', 'billing', 'invoices?', 'refunds?', 'fees?', 'subscriptions?']],
  ['deployment', ['deploy\\w*', 'production', 'prod', 'regions?', 'release (?:config|pipeline|workflow)s?', 'infrastructure', 'dns']],
  ['data migration', ['migrations?', 'migrate', 'schemas?', 'database', 'db', 'backfill']],
  ['an external API', ['webhooks?', 'external api', 'third[- ]party', 'api (?:integration|client)s?']],
  ['a formal proof', ['prove formally', 'formally (?:prove|verify|verified)', 'formal (?:proofs?|verification)', 'prove that [^.?!\\n]{0,120}?\\b(?:never|always)', 'lean ?4', 'lean (?:proofs?|theorems?|files?|models?)', '(?:in|with|using) lean']],
  ['data deletion', ['(?:delete|drop|truncate|wipe|purge) (?:all |the |every )?(?:data|records|rows|tables?|users|accounts)']],
];

const matchers = areas.map(([name, terms]) => [name, new RegExp(`\\b(?:${terms.join('|')})\\b`, 'i')]);

/** The prompt without code fences, inline code, quoted lines and double-quoted text. */
export function plainText(prompt) {
  return prompt
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^[ \t]*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”/g, ' ');
}

/** The risky areas a prompt names; none for a slash command or a prompt that is not text. */
export function matchAreas(prompt) {
  if (typeof prompt !== 'string' || prompt.trimStart().startsWith('/')) return [];
  const text = plainText(prompt);
  return matchers.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

/** The hook's stdout for a prompt: one JSON line, or '' when no area matches. */
export function hint(prompt) {
  const found = matchAreas(prompt);
  if (!found.length) return '';
  const additionalContext = `Joycraft: this request touches ${found.join(', ')}. Use the joycraft-entry skill before you edit or ask the user.`;
  return `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } })}\n`;
}

export function main() {
  // Fail open: any error means no hint, never a blocked prompt.
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const out = hint(input?.prompt);
    if (out) process.stdout.write(out);
  } catch { /* no hint */ }
  process.exitCode = 0;
}

if (isMainModule(import.meta.url)) main();
