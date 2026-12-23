import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'strate-mcp.cjs');
const CARD = { versions: ['2025-11-25', '2025-06-18'], app: [], tools: [{ name: 'build' }], initialize: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'strate', version: '1.0.0' } } };

function bridge(home) {
  const p = spawn(process.execPath, [SCRIPT], { env: { ...process.env, STRATE_HOME: home }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let rest = '', n = 0;
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    rest += d;
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) { const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1); waiting.get(m.id)?.(m); }
  });
  return {
    ask: (method, params) => new Promise((r) => { const id = ++n; waiting.set(id, r); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); }),
    tell: (method) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    end: () => new Promise((r) => { p.on('close', r); p.stdin.end(); }),
  };
}

function home(card) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'strate-test-'));
  fs.writeFileSync(path.join(d, 'mcp.json'), JSON.stringify(card));
  return d;
}

test('application fermée : la poignée de main et la liste des outils répondent', async () => {
  const dir = home({ ...CARD, url: 'http://127.0.0.1:9/mcp' });
  const b = bridge(dir);
  const hello = await b.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(hello.result.protocolVersion, '2025-06-18');
  b.tell('notifications/initialized');
  assert.deepEqual((await b.ask('tools/list')).result.tools, CARD.tools);
  assert.deepEqual((await b.ask('ping')).result, {});
  assert.match((await b.ask('tools/call', { name: 'build' })).error.message, /not running/);
  await b.end();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('application ouverte ensuite : la session se crée au premier appel', async () => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === '/health') return res.end('{}');
    let text = '';
    for await (const c of req) text += c;
    if (req.method === 'DELETE') { seen.push('DELETE'); return res.end(); }
    const m = JSON.parse(text);
    seen.push(`${m.method} ${req.headers['mcp-session-id'] || '-'}`);
    if (m.id === undefined) return res.writeHead(202).end();
    if (m.method === 'initialize') { res.setHeader('mcp-session-id', 's1'); res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18' } })); }
    res.setHeader('content-type', 'text/event-stream');
    res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\n`);
    return res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'é' }] } })}\n\n`);
  });
  const dir = home({ ...CARD, url: 'http://127.0.0.1:9/mcp' });
  const b = bridge(dir);
  await b.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ ...CARD, url: `http://127.0.0.1:${server.address().port}/mcp` }));
  const [one, two] = await Promise.all([b.ask('tools/call', { name: 'a' }), b.ask('tools/call', { name: 'b' })]);
  assert.equal(one.result.content[0].text, 'é');
  assert.equal(two.result.content[0].text, 'é');
  assert.deepEqual(seen, ['initialize -', 'notifications/initialized s1', 'tools/call s1', 'tools/call s1']);
  await b.end();
  assert.equal(seen.at(-1), 'DELETE');
  server.closeAllConnections();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
