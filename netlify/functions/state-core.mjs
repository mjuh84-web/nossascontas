/* Núcleo puro do estado compartilhado — testável sem Netlify.
   store: { get(): Promise<{version,state}|null>, set(v): Promise<void> } */
export async function handleState({ method, body, passwordHeader, sitePassword, store }) {
  const passwordProtected = Boolean(sitePassword);
  if (passwordProtected && passwordHeader !== sitePassword) {
    return { status: 401, json: { error: 'senha', passwordRequired: true, passwordProtected } };
  }
  if (method === 'GET') {
    const cur = await store.get();
    if (!cur) return { status: 200, json: { version: 0, state: null, passwordProtected } };
    return { status: 200, json: { version: cur.version, state: cur.state, passwordProtected } };
  }
  if (method === 'PUT') {
    if (!body || typeof body.baseVersion !== 'number' || !body.state || typeof body.state !== 'object') {
      return { status: 400, json: { error: 'baseVersion e state são obrigatórios' } };
    }
    const cur = await store.get();
    const curVersion = cur ? cur.version : 0;
    if (body.baseVersion !== curVersion) {
      return { status: 409, json: { error: 'conflito', version: curVersion, state: cur ? cur.state : null, passwordProtected } };
    }
    const next = { version: curVersion + 1, state: body.state, updatedAt: new Date().toISOString() };
    await store.set(next);
    return { status: 200, json: { version: next.version, passwordProtected } };
  }
  return { status: 405, json: { error: 'método não permitido' } };
}
