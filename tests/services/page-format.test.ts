/** Recover values from the shared Markdown presentation of a nested result page. */
import { expect, it } from 'vitest';
import { formatResult } from '@/mcp-server/tools/shared/page.js';

it('preserves nested scalars, verbatim Unicode, source targets, and continuation', () => {
  const markdown = formatResult({
    items: [
      {
        title: '  fala `` e `  ',
        transcript: '  ação\r\n\t````\n👋  ',
        session: { id: '72', label: null, hidden: undefined },
        source_url: 'https://example.invalid/discurso?i=72&lang=pt',
        photo_url: 'https://example.invalid/pessoa.webp#foto',
      },
    ],
    total: null,
    limit: 1,
    offset: 4,
    next_offset: 5,
    continuation: { chamber: 'senado', offset: 5 },
  });
  // Read the code spans, fenced JSON and angle-bracket link destinations.
  const inlineTitle = markdown.match(/^ {4}- ` "title" ` ``` (.*) ```$/m)?.[1];
  const transcript = markdown.match(
    /^ {4}- ` "transcript" `\n\n {6}`````json\n {6}([^\n]+)\n {6}`````$/m,
  )?.[1];
  expect(JSON.parse(inlineTitle ?? 'null')).toBe('  fala `` e `  ');
  expect(JSON.parse(transcript ?? 'null')).toBe('  ação\r\n\t````\n👋  ');
  expect(markdown).toMatch(
    /^ {4}- ` "session" `\n\n {6}- ` "id" ` ` "72" `\n {6}- ` "label" ` ` null `$/m,
  );
  expect(markdown).not.toContain('"hidden"');
  const source = markdown.match(/^ {4}- ` "source_url" ` \[Open source\]\(<([^>]+)>\)$/m);
  const photo = markdown.match(/^ {4}- ` "photo_url" ` !\[Photo\]\(<([^>]+)>\)$/m);
  expect(source?.[1]).toBe('https://example.invalid/discurso?i=72&lang=pt');
  expect(photo?.[1]).toBe('https://example.invalid/pessoa.webp#foto');
  expect(markdown).toMatch(/^- ` "items" `\n\n {2}- \*\*\[0\]\*\*$/m);
  expect(markdown).toMatch(
    /^- ` "total" ` ` null `\n- ` "limit" ` ` 1 `\n- ` "offset" ` ` 4 `\n- ` "next_offset" ` ` 5 `$/m,
  );
  expect(markdown).toMatch(
    /^- ` "continuation" `\n\n {2}- ` "chamber" ` ` "senado" `\n {2}- ` "offset" ` ` 5 `$/m,
  );
});

it('represents a nested object with only absent fields as a recoverable empty object', () => {
  expect(formatResult({ items: [{ session: { label: undefined } }] })).toMatch(
    /^ {4}- ` "session" ` ` \{\} `$/m,
  );
});
