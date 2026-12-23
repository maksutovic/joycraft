import { readFileSync } from 'node:fs';
import { isMainModule } from './main.mjs';

// The prompt hook (Claude Code and Codex: UserPromptSubmit). When a prompt names
// a risky area, it adds one line of context that names the joycraft-entry skill.
// It never blocks a prompt, prints nothing on no match, makes no network call,
// writes no file and logs nothing. Tune the areas here: each area is a name and
// the terms that select it (regular expression source, matched as whole words,
// any case). Everyday words that also name a risky area (checkout, schema, region,
// subscription, fee, invoice) count only beside a word that settles the meaning.
export const areas = [
  ['auth', ['auth', 'authentication', 'authori[sz]ation', 'oauth', 'sso', '(?:log ?in|log ?out|sign[- ]?in|sign[- ]?up)(?! (?:page (?:title|heading|logo)|button (?:label|text|copy|colou?r|icon|style)))', 'passwords?', 'jwt', 'api keys?', '(?:login|user) sessions?', 'session (?:cookie|token|expiry|timeout)s?', 'revoke', 'token revocation', 'rbac', 'rls', 'role[- ]based', 'row[- ]level security', '(?:user|role|admin|access) (?:permissions?|roles?)']],
  ['payments', ['payments?', 'stripe', 'billing', 'refunds?', 'apple pay', 'google pay', 'paypal',
    '(?:cart|guest|paid|payment|store) checkout', 'checkout (?:page|flow|form|session|button|total|price|api)s?',
    '(?:send|create|generate|issue|pay|void) (?:an? |the |all )?invoices?', 'invoice (?:total|amount|payment|tax)(?:s|es)?',
    '(?:platform|service|transaction|processing|application|late) fees?',
    '(?:paid|monthly|annual|yearly|recurring|customer) subscriptions?', 'subscription (?:plan|payment|price|pricing|renewal|tier)s?']],
  ['deployment', ['deploy\\w*', 'vercel[. ]json', 'production', 'prod', '(?:aws|gcp|azure|vercel|cloud|hosting|database) regions?', 'release (?:config|pipeline|workflow)s?', 'infrastructure', 'dns']],
  ['data migration', ['migrations?', 'migrate (?:the |all |our |existing )?(?:data|database|db|users?|customers?|rows|records|tables?|schema)', '(?:database|db|sql|postgres|prisma|drizzle|table) schemas?', 'schema (?:migration|change)s?', 'database', '(?:the|our|live) db', 'backfill',
    '(?:drop|remove|rename|alter) (?:the |an? )?(?:[\\w.]+ )?columns? (?:in|from|of) (?:the )?(?!the )(?!(?:[\\w./]+ )?(?:component|view|page|header|export|csv|ui|screen|grid|layout|list|footer|report|chart|tab|readme|dashboard|spreadsheet|docs?)\\b)[\\w./]+\\b(?! (?:table )?(?:component|view|page|header|export|csv|ui|screen|grid|layout|list|footer|report|chart|tab)\\b)', '(?:rename|alter) (?:the )?(?!the )\\w+ table(?! (?:component|view|page|header|tab|screen|button|row|caption|title)s?)']],
  ['an external API', ['webhooks?', 'external api', 'third[- ]party (?:api|service|integration|provider)s?', 'api integrations?']],
  ['data deletion', ['remove (?:all |the |every )*(?:old |expired )?(?:rows|records)(?! (?:per page|tab|view|page|button|header|count|label|selector)\\b)', '(?:delete|drop|truncate|wipe|purge) (?:all |the |every )*(?:(?:customer|user|order|old|test|production|expired) )*(?:data|records|rows|tables?|users|accounts|\\w+ table)(?! (?:page|view|component|tab|screen|button|test|header|list|link|label|icon)s?)']],
];

const matchers = areas.map(([name, terms]) => [name, new RegExp(`\\b(?:${terms.join('|')})\\b`, 'i')]);

// A source or config file in inline code (`stripe-webhook.ts`) names its area; other inline code
// (`stripe.checkout.create`) and test files do not. "database" in a file name says too little.
const codeFile = /^[\w@./-]+\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|php|cs|sql|ya?ml|toml|json|tf|sh|prisma|vue|svelte)$/i;
const fileWords = (code) => (!codeFile.test(code) || /(?:^|[._/-])(?:tests?|specs?|mocks?|fixtures?|stories)(?=[._/-])/i.test(code) ? ' '
  : ` ${code.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[^A-Za-z\d]+/g, ' ').replace(/\bdatabase\b/gi, ' ')} `);

/** The prompt without code fences, inline code that is not a source file, quoted lines and double-quoted text. */
export function plainText(prompt) {
  return prompt
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ')
    .replace(/`([^`\n]*)`/g, (_, code) => fileWords(code.trim()))
    .replace(/^[ \t]*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”/g, ' ');
}

// One question and nothing else: "what does the auth module do?". "Can you add ...?" and
// "why don't you deploy it?" are requests, so they do not count.
// A second part that asks for work ("..., and can you switch it to PayPal?") makes it a request;
// "X and Y" does not.
const request = '(?:[,;]| and| but| then) (?:(?:and|then|also|so) )*(?:please|(?:can|could|would|will) you|(?:add|change|move|switch|update|fix|remove|delete|drop|rename|replace|make|set|turn|create|build|write|implement|deploy|migrate|run) )';
const questionOnly = new RegExp(String.raw`^\s*(?:(?:(?:what|where|when|why|how)(?:['’]s| (?:is|are|was|were|does|do|did|has|have))|which|who|(?:is|are|was|were|does|did|has|have)|do (?:we|i|they|our|users)) (?:(?!${request})[^?.!\n]|\.(?=\S))*\?|(?:(?:can|could) you )?explain (?:how|what|why|where|when) (?:(?! and )[^?.!,;\n]|\.(?=\S))*[?.]?)\s*$`, 'i');

/** The risky areas a prompt names; none for a slash command, a plain question or a prompt that is not text. */
export function matchAreas(prompt) {
  if (typeof prompt !== 'string' || prompt.trimStart().startsWith('/') || questionOnly.test(prompt)) return [];
  const text = plainText(prompt);
  return matchers.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

/** The hook's stdout for a prompt: one JSON line, or '' when no area matches. */
export function hint(prompt) {
  const found = matchAreas(prompt);
  if (!found.length) return '';
  const additionalContext = `Joycraft: this prompt names ${found.join(', ')}. If it asks to change that, use the joycraft-entry skill before you edit or ask the user. For a question, or work already in a Joycraft queue, carry on.`;
  return `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } })}\n`;
}

/** Joycraft's hook command imports this file and calls main (src/route-hook.ts). */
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
