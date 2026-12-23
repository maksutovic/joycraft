import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { loadArtifact, localState, openOnPage, saveLocal } from './model.mjs';
import { renderArtifact } from './render.mjs';

export async function startArtifact({ root = process.cwd(), brief, view, docs, theme, wait = false, port = 0 }) {
  const args = { root, brief, view, docs, theme };
  await loadArtifact(args);
  let inProgress = 0, lastReply = 0;
  const token = randomBytes(24).toString('hex');
  let url;
  // A save against an older brief or view is a source conflict: say so, with the
  // current revisions, so the page reloads and keeps answers to unchanged questions.
  const conflictBody = async (error, request) => {
    try {
      const { source } = (await loadArtifact(args)).model;
      if (request?.revision !== source.revision || request?.viewRevision !== source.viewRevision) {
        return { error: error.message, conflict: true, revision: source.revision, viewRevision: source.viewRevision };
      }
    } catch { /* the original error is the useful one */ }
    return { error: error.message };
  };
  const server = createServer(async (request, response) => {
    inProgress += 1;
    response.once('close', () => { inProgress -= 1; lastReply = Date.now(); });
    const send = (status, data, type = 'application/json') => {
      response.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      response.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    try {
      if (request.headers.host !== new URL(url).host) return send(403, { error: 'Invalid host' });
      const path = new URL(request.url, url).pathname;
      if (request.method === 'GET' && path === '/') {
        response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${token}'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
        return send(200, await renderArtifact((await loadArtifact(args)).model, { token }), 'text/html');
      }
      // A page of documents only has no answers to load or save.
      if (!brief) return send(404, { error: 'Not found' });
      if (request.method === 'GET' && path === '/state') return send(200, localState((await loadArtifact(args)).model, { wait }));
      if (request.method === 'POST' && path === '/answers') {
        if (request.headers.origin !== url || request.headers['x-artifact-token'] !== token) return send(403, { error: 'Invalid origin or token' });
        if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) return send(415, { error: 'Send application/json' });
        let body = '';
        for await (const part of request) {
          body += part;
          if (Buffer.byteLength(body) > 500_000) return send(413, { error: 'Answer request too large' });
        }
        const answerRequest = JSON.parse(body);
        try { return send(200, await saveLocal({ ...args, wait, request: answerRequest })); }
        catch (error) { return send(409, await conflictBody(error, answerRequest)); }
      }
      return send(404, { error: 'Not found' });
    } catch (error) { return send(409, { error: error.message }); }
  });
  await new Promise((accept, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', accept); });
  url = `http://127.0.0.1:${server.address().port}`;
  /** Resolve when the page has no open question left, however it was answered. The page reads its
   * saved answers back after a save, so wait for each reply to end and then for a quiet moment. */
  const answered = async ({ every = 400, quiet = 1200, patience = 60_000 } = {}) => {
    for (let broken = null; ;) {
      // A brief that is being written, or broken for a moment, is not an answer: look again.
      const model = await loadArtifact(args).then(loaded => { broken = null; return loaded.model; }, error => { broken = { since: broken?.since ?? Date.now(), error }; return null; });
      if (broken) {
        // Archived or renamed while the page waited, or broken for good: this address never gets an answer.
        const isGone = !existsSync(resolve(root, brief));
        if (Date.now() - broken.since > Math.min(patience, isGone ? 5000 : Infinity)) throw new Error(isGone ? `${brief} is no longer there, so this page cannot save an answer` : `This page can no longer read its files, so it cannot save an answer: ${broken.error.message}`);
      }
      if (model && !openOnPage(model).length && !inProgress && Date.now() - lastReply >= quiet) return model;
      await pause(every);
    }
  };
  return { server, url, answered, close: () => new Promise((accept, reject) => server.close(error => error ? reject(error) : accept())) };
}
