import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const runtimeDir = join(__dirname, '../payload/.joycraft/runtime');
const { parseYaml, checkGlob, globToRegExp } = await import(join(runtimeDir, 'config.mjs'));
const { redact } = await import(join(runtimeDir, 'redact.mjs'));
const { renderDocument } = await import(join(runtimeDir, 'artifacts/document.mjs'));
const { renderArtifact } = await import(join(runtimeDir, 'artifacts/render.mjs'));
const { doneWhenLines, lookResult } = await import(join(runtimeDir, 'close.mjs'));
const { managedBlock, managedClose, managedOpen, managedState, proseLines, unmappedAreas } = await import(join(runtimeDir, 'wiring.mjs'));
const { acceptanceBullets, namesCommand } = await import(join(runtimeDir, 'queue-check.mjs'));

const SETTINGS = { numRuns: 500, seed: 20261209 };

const mdChunkArb = fc.string({
  unit: fc.constantFrom('a', 'b', ' ', '\n', '\r', '`', '~', '*', '_', '#', '-', '[', ']', '(', ')', '<', '>', '"', "'", '\\', ':', '/', '.'),
  minLength: 0,
  maxLength: 30,
});

describe('runtime regression fixes (fast-check bug hunt)', () => {
  it('parseYaml handles escaped quotes in flow lists, doubled single quotes, and __proto__ keys safely', () => {
    expect(parseYaml('items: ["\\"", "a, \\"b\\"", "c"]')).toEqual({ items: ['"', 'a, "b"', 'c'] });
    expect(parseYaml("note: 'it''s #kept' # trailing\n")).toEqual({ note: "it's #kept" });
    expect(parseYaml("items: ['it''s, ok', 'two']\n")).toEqual({ items: ["it's, ok", 'two'] });

    const parsed = parseYaml('__proto__:\n  polluted: true\n') as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  });

  it('redact scrubs Authorization headers in both raw and JSON-quoted formats', () => {
    const token = 'secret_tok_1234567890';
    expect(redact(`Authorization: Bearer ${token}`)).not.toContain(token);
    expect(redact(`{"Authorization": "Bearer ${token}"}`)).not.toContain(token);
    expect(redact(`'Authorization': 'Basic ${token}'`)).not.toContain(token);
  });

  it('renderDocument never produces crossing inline emphasis tags', () => {
    const { html } = renderDocument('*__*__');
    const stripped = html.replace(/<code>[\s\S]*?<\/code>/g, '');
    const stack: string[] = [];
    for (const m of stripped.matchAll(/<(\/?)(strong|em|del)>/g)) {
      if (m[1] === '/') expect(stack.pop()).toBe(m[2]);
      else stack.push(m[2]);
    }
    expect(stack).toEqual([]);
    expect(renderDocument('**_bold italic_**').html).toContain('<strong><em>bold italic</em></strong>');
  });

  it('doneWhenLines and lookResult ignore fenced code blocks and stop before Look: lines', () => {
    const brief = [
      '# Brief',
      '',
      '## Done when',
      '- Real item `test: tests/a.test.ts`',
      '',
      '```markdown',
      '## Done when',
      '- Fake item inside code block',
      'Look: fake inside code',
      '```',
      '',
      'Look: OK',
    ].join('\n');
    expect(doneWhenLines(brief).map((x: { text: string }) => x.text)).toEqual(['Real item `test: tests/a.test.ts`']);
    expect(lookResult(brief)).toBe('OK');
  });
});

describe('runtime property invariants (seeded)', () => {
  it('parseYaml round-trips double-quoted strings in maps and flow lists', () => {
    const valArb = fc.string({
      unit: fc.constantFrom('a', 'b', ' ', ',', '"', "'", '\\', '#', ':'),
      minLength: 0,
      maxLength: 16,
    });
    fc.assert(
      fc.property(valArb, fc.array(valArb, { minLength: 0, maxLength: 5 }), (val, items) => {
        const yaml = `key: ${JSON.stringify(val)}\nitems: [${items.map((x) => JSON.stringify(x)).join(', ')}]\n`;
        const parsed = parseYaml(yaml) as { key: string; items: string[] };
        expect(parsed.key).toBe(val);
        expect(parsed.items).toEqual(items);
      }),
      SETTINGS,
    );
  });

  it('globToRegExp escapes regex metacharacters and never treats . as wildcard', () => {
    const segArb = fc.string({
      unit: fc.constantFrom('a', 'b', '.', '+', '(', ')', '$', '^', '|', '-', '_'),
      minLength: 1,
      maxLength: 10,
    });
    fc.assert(
      fc.property(fc.array(segArb, { minLength: 1, maxLength: 3 }), (segs) => {
        const filePath = segs.join('/');
        checkGlob(filePath);
        const re = globToRegExp(filePath);
        expect(re.test(filePath)).toBe(true);
        if (filePath.includes('.')) expect(re.test(filePath.replace('.', 'X'))).toBe(false);
      }),
      SETTINGS,
    );
  });

  it('wiring.mjs managedState and proseLines ignore fenced code blocks across LF and CRLF', () => {
    const fencePairArb = fc.constantFrom(['```', ''], ['```', 'md'], ['~~~', 'ts'], ['~~~~', '~~~md `inline`']);
    fc.assert(
      fc.property(fencePairArb, fc.constantFrom('\n', '\r\n'), fc.boolean(), ([fence, lang], eol, includeReal) => {
        const fake = [`${fence}${lang}`, managedOpen, '- fake line', managedClose, fence].join(eol);
        const doc = includeReal ? ['# Title', '', managedBlock, '', fake].join(eol) : ['# Title', '', fake].join(eol);
        expect(managedState(doc).state).toBe(includeReal ? 'block' : 'none');
        expect(proseLines(doc).join('\n')).not.toContain('- fake line');
      }),
      SETTINGS,
    );
    expect(unmappedAreas('## Not yet mapped\n- one\n```\n- two\n```\n- three\n')).toEqual(['one', 'three']);
  });

  it('redact is idempotent and scrubs common secret shapes across formats', () => {
    const tokArb = fc.string({ unit: fc.constantFrom('a', 'B', '0', '9', '_', '-'), minLength: 16, maxLength: 24 });
    fc.assert(
      fc.property(tokArb, (tok) => {
        const alnum = tok.replace(/[^A-Za-z0-9]/g, '0');
        for (const [sample, secret] of [
          [`sk-${tok}`, tok],
          [`ghp_${alnum}AAAA`, alnum],
          [`Authorization: Bearer ${tok}`, tok],
          [`{"Authorization": "Bearer ${tok}"}`, tok],
          [`API_KEY="${tok}"`, tok],
        ] as const) {
          const once = redact(sample);
          expect(once).not.toContain(secret);
          expect(redact(once)).toBe(once);
        }
      }),
      SETTINGS,
    );
  });

  // Every tag the writer makes has this exact form; anything else in the output is a broken-out attribute or tag.
  const written = { a: ['href', 'target', 'rel'], span: ['class', 'title'], img: ['class', 'src', 'alt'], code: [], strong: [], em: [], del: [], br: [], p: [], pre: ['class'], h1: ['id'], h2: ['id'], h3: ['id'], h4: ['id'], h5: ['id'], h6: ['id'], ul: [], ol: ['start'], li: [], blockquote: [], hr: [] } as Record<string, string[]>;
  const strayMarkup = (html: string) => {
    const problems: string[] = [];
    const rest = html.replace(/<(\/?)([a-z][a-z0-9]*)((?: [a-z-]+="[^"<>]*")*)>/g, (_, _close, tag, attributes) => {
      for (const [, name] of attributes.matchAll(/ ([a-z-]+)="/g)) if (!written[tag]?.includes(name)) problems.push(`${tag} ${name}`);
      return '';
    });
    if (/[<>]/.test(rest)) problems.push(rest);
    return problems;
  };

  it('[AC:r3-links] a link nested in a URL never ends the attribute it sits in', () => {
    const payload = "<https://e.com/[docs](https://a/autofocus/onfocus=document.title='SCRIPT-RAN'//)>";
    expect(strayMarkup(renderDocument(payload).html)).toEqual([]);
    // Escapes and nested images still work.
    expect(renderDocument('[a](https://e.com/foo\\_bar)').html).toContain('href="https://e.com/foo_bar"');
    expect(renderDocument('[![i](x.png)](https://e.com)').html).toContain('<a href="https://e.com" target="_blank" rel="noopener noreferrer"><span class="jca-doc-ref" title="x.png">');
    const part = fc.constantFrom('<https://e.com/', 'https://a/', 'mailto:b', '[x](', '![y](', '[', ']', '(', ')', '<', '>', '`', '``', '\\', '"', ' ', '/', 'onfocus=alert(1)', ' onclick="x" ', '//', '*', '_', '#', 'a');
    fc.assert(fc.property(fc.array(part, { minLength: 1, maxLength: 14 }), (parts) => { expect(strayMarkup(renderDocument(parts.join('')).html)).toEqual([]); }), { ...SETTINGS, numRuns: 5000 });
  });

  it('renderDocument keeps emphasis HTML balanced and escapes XSS payloads', () => {
    const inlineArb = fc.string({ unit: fc.constantFrom('a', 'b', '*', '_', '~', '`', '[', ']', '(', ')', ' ', '\n'), minLength: 1, maxLength: 30 });
    fc.assert(
      fc.property(inlineArb, (src) => {
        const { html } = renderDocument(src);
        const stripped = html.replace(/<code>[\s\S]*?<\/code>/g, '');
        const stack: string[] = [];
        for (const m of stripped.matchAll(/<(\/?)(strong|em|del)>/g)) {
          if (m[1] === '/') expect(stack.pop()).toBe(m[2]);
          else stack.push(m[2]);
        }
        expect(stack).toEqual([]);
      }),
      SETTINGS,
    );
    const xss = renderDocument('# <script>alert(1)</script>\n\n[x](javascript:alert(1))\n').html.toLowerCase();
    expect(xss).not.toContain('<script>');
    expect(xss).not.toContain('href="javascript:');
  });

  it('renderArtifact safely embeds special titles and paths', async () => {
    const html = await renderArtifact({
      mode: 'portable',
      title: '</title><script>alert(1)</script>',
      documents: [{ path: '</script><img onerror=alert(1)>', html: '<p>ok</p>', diagrams: 0 }],
    });
    expect(html.toLowerCase()).not.toContain('<script>alert(1)</script>');
    expect(html.toLowerCase()).not.toContain('<img onerror=');
  });

  it('doneWhenLines and lookResult hold across LF/CRLF and fence variants', () => {
    fc.assert(
      fc.property(fc.constantFrom('\n', '\r\n'), fc.constantFrom('```', '~~~'), (eol, fence) => {
        const brief = [
          '# Brief',
          '## Done when',
          '- Real item `test: tests/a.test.ts`',
          '',
          `${fence}md`,
          '## Done when',
          '- Fake inside fence',
          'Look: fake',
          fence,
          '',
          'Look: OK',
        ].join(eol);
        expect(doneWhenLines(brief).map((x: { text: string }) => x.text)).toEqual(['Real item `test: tests/a.test.ts`']);
        expect(lookResult(brief)).toBe('OK');
      }),
      SETTINGS,
    );
  });

  it('queue-check acceptanceBullets and namesCommand never throw on adversarial inputs', () => {
    const cmdArb = fc.string({ unit: fc.constantFrom('a', 'b', ' ', '-', '.', '+', '(', ')', '[', ']', '$', '^', '*', '?'), minLength: 1, maxLength: 15 });
    fc.assert(
      fc.property(cmdArb, mdChunkArb, (cmd, text) => {
        const res = acceptanceBullets(`# Spec\n\n## Acceptance\n- [ ] [AC:1] ${text}\n  - Check: \`${cmd}\`\n`);
        expect(res.section).toBe(true);
        expect(typeof namesCommand(text, cmd)).toBe('boolean');
      }),
      SETTINGS,
    );
  });
});
