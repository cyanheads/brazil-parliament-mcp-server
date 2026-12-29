/** Stdio startup and expense failure logging with an offline Câmara response. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { beforeEach, expect, it } from 'vitest';

function startServer(signal: AbortSignal) {
  const entry = new URL('../../src/index.ts', import.meta.url).href;
  const server = spawn(
    'bun',
    [
      '--no-env-file',
      '--eval',
      `globalThis.fetch = async () => Response.json({ code: 123 }, { status: 400 }); await import(${JSON.stringify(entry)});`,
    ],
    {
      cwd: tmpdir(),
      signal,
      env: {
        PATH: process.env.PATH,
        MCP_TRANSPORT_TYPE: 'stdio',
        LOG_TOOL_FAILURE_PAYLOADS: 'true',
        NO_COLOR: '1',
      },
    },
  );
  const closed = once(server, 'close').then(
    ([code]) => ({ code }),
    (error: unknown) => ({ error }),
  );
  const replies = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  let logs = '';
  server.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    logs += chunk;
  });
  const send = (method: string, params?: object, id?: number) => {
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  };
  return { server, replies, closed, send, logs: () => logs };
}

let session: ReturnType<typeof startServer>;

// Initialize the actual MCP session before starting the failure-logging exchange.
beforeEach(async ({ signal }) => {
  session = startServer(signal);
  const { server, replies, send } = session;
  try {
    send(
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      },
      1,
    );
    const initialized = (await replies.next()).value;
    assert(initialized, 'Missing initialization response');
    expect(JSON.parse(initialized)).toMatchObject({ id: 1, result: {} });
    send('notifications/initialized');
  } catch (error) {
    server.kill();
    await session.closed;
    throw error;
  }
});

it('redacts the supplier identifier from opt-in expense failure logs', {
  timeout: 4_000,
}, async () => {
  const supplierId = '000.000.000-00';
  const { server, replies, closed, send } = session;
  try {
    send(
      'tools/call',
      {
        name: 'brparl_search_expenses',
        arguments: { chamber: 'camara', member_id: '9001', supplier_id: supplierId },
      },
      2,
    );
    const response = (await replies.next()).value;
    assert(response, 'Missing tools/call response');
    expect(JSON.parse(response)).toMatchObject({
      id: 2,
      result: {
        isError: true,
        content: [{ type: 'text', text: expect.stringContaining('HTTP 400') }],
        structuredContent: { error: { data: { upstreamCode: 123 } } },
      },
    });
    expect(response).not.toContain(supplierId);
  } finally {
    server.stdin.end();
    await closed;
  }
  const result = await closed;
  if ('error' in result) throw result.error;
  const logs = session.logs();
  expect(result.code, logs).toBe(0);
  expect(logs.includes(supplierId)).toBe(false);
  expect(
    logs
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
  ).toContainEqual(
    expect.objectContaining({
      msg: 'Tool failure payload: brparl_search_expenses',
      toolInput: JSON.stringify({
        chamber: 'camara',
        member_id: '9001',
        supplier_id: '[REDACTED]',
      }),
      toolInputTruncated: false,
    }),
  );
});
