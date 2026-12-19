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
    if (!body || !Number.isInteger(body.baseVersion) || body.baseVersion < 0 ||
        !body.state || typeof body.state !== 'object' || Array.isArray(body.state) ||
        !Array.isArray(body.state.debts) || !Array.isArray(body.state.cards)) {
      return { status: 400, json: { error: 'baseVersion e state são obrigatórios' } };
    }
    if (JSON.stringify(body.state).length > 2000000) {
      return { status: 413, json: { error: 'estado grande demais' } };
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
