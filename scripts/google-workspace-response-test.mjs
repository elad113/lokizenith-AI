import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import express from 'express';
import { sendWorkspaceJson } from '../src/server/workspaceJson.ts';

test('large workspace data streams without dropping bytes or hitting the 32 MiB non-streaming cap', async () => {
  const content = 'x'.repeat(33 * 1024 * 1024) + '✓ סוף';
  const app = express();
  app.get('/large', (_req, res) => sendWorkspaceJson(res, { data: { content } }));
  app.get('/small', (_req, res) => sendWorkspaceJson(res, { data: { content: 'small' } }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const small = await fetch(base + '/small');
    assert.ok(small.headers.get('content-length'));
    assert.deepEqual(await small.json(), { data: { content: 'small' } });
    const large = await fetch(base + '/large');
    assert.equal(large.headers.get('transfer-encoding'), 'chunked');
    assert.equal(large.headers.get('content-length'), null);
    assert.equal((await large.json()).data.content, content);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('OAuth callback selects the compact session response without duplicating it', async () => {
  const server = await readFile(new URL('../server.ts', import.meta.url), 'utf8');
  const callback = server.slice(server.indexOf('const handleGoogleOAuthCallback'), server.indexOf("app.get(['/auth/callback'"));
  assert.match(callback, /buildAuthSuccessResponse\(out, true\)/);
  assert.doesNotMatch(callback, /auth: authPayload/);
  assert.ok(server.indexOf('if (compact) return') < server.indexOf('data: store.userData[out.user.id]', server.indexOf('function buildAuthSuccessResponse')));
});
