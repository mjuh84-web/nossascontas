import { getStore } from '@netlify/blobs';
import { handleState } from './state-core.mjs';

export default async (req) => {
  const blobs = getStore('dividas-do-casal');
  const store = {
    async get() { return await blobs.get('estado-compartilhado', { type: 'json' }); },
    async set(v) { await blobs.setJSON('estado-compartilhado', v); }
  };
  let body = null;
  if (req.method === 'PUT') {
    try { body = await req.json(); } catch { body = null; }
  }
  const result = await handleState({
    method: req.method,
    body,
    passwordHeader: req.headers.get('x-site-password') || '',
    sitePassword: process.env.SITE_PASSWORD || '',
    store
  });
  return new Response(JSON.stringify(result.json), {
    status: result.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
};
