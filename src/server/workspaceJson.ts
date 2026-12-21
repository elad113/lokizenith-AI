import type { Response } from 'express';

const STREAM_AT = 1024 * 1024;

export function sendWorkspaceJson(res: Response, payload: unknown): Response {
  const body = JSON.stringify(payload);
  res.type('json');
  // res.send() sets a Content-Length. Cloud Run caps those responses at
  // 32 MiB, so let Node use chunked encoding for large workspaces.
  if (Buffer.byteLength(body) < STREAM_AT) return res.send(body);
  res.write(body);
  return res.end();
}
