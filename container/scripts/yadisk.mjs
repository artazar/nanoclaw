#!/usr/bin/env node
// Yandex Disk CLI for agent containers. Talks to cloud-api.yandex.net through
// the OneCLI gateway (HTTPS_PROXY + NODE_USE_ENV_PROXY), which injects the
// OAuth token — the container never sees it. Each group works inside its own
// subfolder of the app folder: app:/<NANOCLAW_GROUP_FOLDER>/.

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const API = 'https://cloud-api.yandex.net/v1/disk';
const GROUP = process.env.NANOCLAW_GROUP_FOLDER || 'shared';
const ROOT = `app:/${GROUP}`;

const USAGE = `Usage:
  yadisk upload <local-file> [remote-name]   Upload and print a public link
  yadisk ls [remote-dir]                     List files
  yadisk link <remote-name>                  Print (and create) a public link
  yadisk download <remote-name> <local-file> Download a file
  yadisk rm <remote-name>                    Delete a file (moves to Disk trash)
  yadisk info                                Show the group folder and usage

Remote names are relative to this group's folder (${ROOT}).`;

class DiskError extends Error {}

function remote(name = '') {
  const clean = name.replace(/^\/+/, '');
  if (clean.split('/').includes('..')) throw new DiskError('".." is not allowed in remote names');
  return clean ? `${ROOT}/${clean}` : ROOT;
}

async function api(method, endpoint, params = {}, okStatuses = []) {
  const url = new URL(API + endpoint);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { method, signal: AbortSignal.timeout(60_000) });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (res.ok || okStatuses.includes(res.status)) return { status: res.status, body };
  if (res.status === 401) {
    throw new DiskError('Yandex Disk is not enabled for this group (no credentials). Ask the owner to grant access in OneCLI.');
  }
  throw new DiskError(`${method} ${endpoint} failed: HTTP ${res.status} ${body.error || ''} ${body.message || body.description || ''}`.trim());
}

async function ensureFolder(dirPath) {
  // Create each level; 409 means it already exists.
  const parts = dirPath.replace(/^app:\//, '').split('/').filter(Boolean);
  let cur = 'app:';
  for (const p of parts) {
    cur += `/${p}`;
    await api('PUT', '/resources', { path: cur }, [409]);
  }
}

async function publicLink(p) {
  await api('PUT', '/resources/publish', { path: p });
  const { body } = await api('GET', '/resources', { path: p, fields: 'public_url' });
  return body.public_url;
}

function human(n) {
  if (n == null) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

async function upload(local, name) {
  if (!local) throw new DiskError(USAGE);
  const stat = fs.statSync(local);
  if (!stat.isFile()) throw new DiskError(`Not a file: ${local}`);
  const target = remote(name || path.basename(local));
  await ensureFolder(path.posix.dirname(target));
  const { body } = await api('GET', '/resources/upload', { path: target, overwrite: 'true' });
  const t0 = Date.now();
  const res = await fetch(body.href, {
    method: body.method || 'PUT',
    body: await fs.openAsBlob(local),
    signal: AbortSignal.timeout(30 * 60_000),
  });
  if (!res.ok && res.status !== 201 && res.status !== 202) {
    throw new DiskError(`Upload failed: HTTP ${res.status} ${await res.text()}`);
  }
  const link = await publicLink(target);
  console.log(`Uploaded ${human(stat.size)} in ${((Date.now() - t0) / 1000).toFixed(1)}s → ${target}`);
  console.log(`Public link: ${link}`);
}

async function ls(dir) {
  const target = remote(dir);
  const { status, body } = await api('GET', '/resources', {
    path: target, limit: 200, sort: '-modified',
    fields: '_embedded.items.name,_embedded.items.type,_embedded.items.size,_embedded.items.modified,_embedded.items.public_url,_embedded.total',
  }, [404]);
  if (status === 404) { console.log(`(empty — ${target} does not exist yet)`); return; }
  const items = body._embedded?.items || [];
  if (!items.length) { console.log(`(empty) ${target}`); return; }
  console.log(`${target} — ${body._embedded.total} item(s):`);
  for (const it of items) {
    const kind = it.type === 'dir' ? '[dir]' : human(it.size).padStart(9);
    console.log(`${kind}  ${it.modified?.slice(0, 16).replace('T', ' ')}  ${it.name}${it.public_url ? `  ${it.public_url}` : ''}`);
  }
}

async function download(name, local) {
  if (!name || !local) throw new DiskError(USAGE);
  const { body } = await api('GET', '/resources/download', { path: remote(name) });
  const res = await fetch(body.href, { signal: AbortSignal.timeout(30 * 60_000) });
  if (!res.ok) throw new DiskError(`Download failed: HTTP ${res.status}`);
  fs.mkdirSync(path.dirname(path.resolve(local)), { recursive: true });
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(local));
  console.log(`Downloaded ${human(fs.statSync(local).size)} → ${local}`);
}

async function rm(name) {
  if (!name) throw new DiskError(USAGE);
  const { status, body } = await api('DELETE', '/resources', { path: remote(name) }, [202]);
  if (status === 202 && body.href) {
    // Folder deletes run asynchronously; wait (up to ~60s) for the operation.
    const opId = body.href.split('/operations/')[1];
    for (let i = 0; i < 30; i++) {
      const op = await api('GET', `/operations/${opId}`);
      if (op.body.status === 'success') break;
      if (op.body.status === 'failed') throw new DiskError(`Delete of ${remote(name)} failed`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  console.log(`Deleted ${remote(name)} (in Disk trash)`);
}

async function info() {
  await ensureFolder(ROOT);
  const { body } = await api('GET', '/resources', { path: ROOT, fields: 'path,_embedded.total', limit: 0 });
  console.log(`Group folder: ${body.path} (${body._embedded?.total ?? 0} item(s))`);
}

const [cmd, ...args] = process.argv.slice(2);
const commands = { upload, ls, link: async (n) => console.log(await publicLink(remote(n))), download, rm, info };
try {
  if (!commands[cmd]) { console.log(USAGE); process.exit(cmd ? 2 : 0); }
  await commands[cmd](...args);
} catch (err) {
  console.error(`yadisk: ${err instanceof DiskError ? err.message : err.stack || err}`);
  process.exit(1);
}
