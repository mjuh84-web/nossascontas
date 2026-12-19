'use strict';
const M = window.Motor;
let state = M.emptyState();
let version = 0;
let passwordProtected = false;
let dirty = false;
let saveTimer = null;
let previewItems = [];
let manualOwner = 'nossa';
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const today = () => M.todayISO();
const fmt = v => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const fmtDate = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '—';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3800);
}
function setSync(msg) { $('#sync').textContent = msg; }
function headers() {
  const h = { 'content-type': 'application/json' };
  const pw = localStorage.getItem('dc-senha');
  if (pw) h['x-site-password'] = pw;
  return h;
}

async function load(showLockOn401) {
  try {
    const r = await fetch('/api/state', { headers: headers(), cache: 'no-store' });
    if (r.status === 401) {
      passwordProtected = true;
      if (showLockOn401 !== false) $('#lock').classList.remove('hidden');
      setSync('senha necessária');
      return false;
    }
    const data = await r.json();
    passwordProtected = !!data.passwordProtected;
    if (data.state) { state = Object.assign(M.emptyState(), data.state); }
    version = data.version || 0;
    dirty = false;
    $('#lock').classList.add('hidden');
    setSync('sincronizado ✓');
    render();
    return true;
  } catch (e) {
    setSync('sem conexão — tentando de novo');
    return false;
  }
}

function scheduleSave() {
  dirty = true;
  setSync('salvando…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}
async function save() {
  try {
    const r = await fetch('/api/state', {
      method: 'PUT', headers: headers(),
      body: JSON.stringify({ baseVersion: version, state })
    });
    const data = await r.json();
    if (r.status === 409) {
      /* Outro aparelho alterou: recarrega sem sobrescrever. */
      if (data.state) state = Object.assign(M.emptyState(), data.state);
      version = data.version || version;
      dirty = false;
      render();
      setSync('sincronizado ✓');
      toast('O outro aparelho alterou agora. Recarreguei a versão mais nova — confira e refaça se precisar.');
      return;
    }
    if (r.status === 401) { $('#lock').classList.remove('hidden'); return; }
    if (!r.ok) throw new Error(data.error || 'erro');
    version = data.version;
    dirty = false;
    setSync('sincronizado ✓');
  } catch (e) {
    setSync('não salvou — sem conexão');
    setTimeout(() => { if (dirty) save(); }, 5000);
  }
}

/* Sincronização: polling curto + ao voltar para a aba */
setInterval(async () => {
  if (dirty || document.hidden) return;
  try {
    const r = await fetch('/api/state', { headers: headers(), cache: 'no-store' });
    if (!r.ok) return;
    const data = await r.json();
    if (data.version !== version && data.state) {
      state = Object.assign(M.emptyState(), data.state);
      version = data.version;
      render();
      setSync('sincronizado ✓');
    }
  } catch (e) { /* silencioso */ }
}, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !dirty) load(false); });

function changed() { render(); scheduleSave(); }

/* ---------- Render ---------- */
function debtSub(d) {
  const parts = [];
  if (d.type === 'fixa') parts.push('conta fixa mensal' + (d.variable ? ' (valor varia)' : ''));
  else parts.push('parcela ' + (d.currentInstallment || 1) + '/' + (d.totalInstallments || 1));
  const next = M.debtNextDue(d, state.cards);
  if (d.status === 'quitada') parts.push('quitada em ' + fmtDate(d.finishedAt));
  else if (next) parts.push('vence ' + fmtDate(next));
  const end = M.debtEndDate(d, state.cards);
  if (end && d.status !== 'quitada' && d.type !== 'fixa') parts.push('acaba ' + fmtDate(end));
  if (d.partialPaid) parts.push('já pagou ' + fmt(d.partialPaid) + ' desta parcela');
  if (d.cardId) {
    const c = state.cards.find(x => x.id === d.cardId);
    if (c) parts.push('cartão ' + c.name + ' (fecha ' + c.closingDay + ', vence ' + c.dueDay + ')');
  }
  return parts.join(' · ');
}
function debtItem(d, withActions) {
  const overdue = d.status !== 'quitada' && d.owner !== 'terceiro' && M.debtNextDue(d, state.cards) && M.debtNextDue(d, state.cards) < today();
  return '<div class="item' + (overdue ? ' overdue' : '') + '">' +
    '<div class="head"><div class="name">' + esc(d.name) + '</div><div class="amount">' + fmt(d.amount) + '</div></div>' +
    '<div class="sub">' + esc(d.category || 'Outros') + ' · ' + esc(debtSub(d)) + (overdue ? ' · <b>VENCIDA</b>' : '') + '</div>' +
    (withActions ? '<div class="actions">' +
      '<button class="btn primary" data-pay="' + d.id + '">Paguei</button>' +
      '<button class="btn" data-partial="' + d.id + '">Parcial</button>' +
      '<button class="btn danger" data-del="' + d.id + '">Apagar</button></div>' : '') +
    '</div>';
}
function render() {
  const meta = M.computeMeta(state, today());
  const months = M.monthTotals(state, today());
  $('#meta-value').textContent = fmt(meta.targetGross);
  let detail = '';
  if (!meta.worstWindow) detail = 'Nenhum vencimento próximo. Cadastre as dívidas em Adicionar.';
  else if (meta.targetGross <= 0) detail = 'Guardado e salário cobrem os próximos vencimentos. Sobra adianta a conta seguinte.';
  else detail = 'Para vencer ' + fmtDate(meta.worstWindow.date) + ' (' + fmt(meta.worstWindow.cumDue) + ' acumulado) em ' + meta.worstWindow.workdays + ' dia(s) de trabalho' +
    (meta.costs ? ', já com ' + fmt(meta.costs) + '/dia de combustível/manutenção' : '') + '. Teto: ' + fmt(meta.ceiling) + '/dia.';
  if (!meta.todayIsWorkday && meta.targetGross > 0) detail += ' Hoje não é dia de rodar — essa é a meta por dia de trabalho.';
  $('#meta-detail').textContent = detail;
  const def = $('#meta-deficit');
  if (meta.deficitPerDay > 0) {
    def.classList.remove('hidden');
    def.textContent = '⚠️ Acima do teto: precisa ' + fmt(meta.targetGross) + '/dia, teto é ' + fmt(meta.ceiling) + ' — déficit de ' + fmt(meta.deficitPerDay) + '/dia (' + fmt(meta.deficitTotal) + ' na janela).';
  } else def.classList.add('hidden');
  $('#total-debts').textContent = fmt(M.totalDebts(state));
  $('#reserve-value').textContent = fmt(state.settings.reserve || 0);
  $('#this-month').textContent = fmt(months.thisMonth);
  $('#next-month').textContent = fmt(months.nextMonth);

  $('#overdue-box').innerHTML = meta.overdue.length
    ? '<div class="deficit">🔴 ' + meta.overdue.length + ' vencida(s): ' + meta.overdue.map(e => esc(e.name) + ' ' + fmt(e.amount) + ' (' + fmtDate(e.date) + ')').join(' · ') + '</div>'
    : '';

  let events = [];
  state.debts.forEach(d => { events = events.concat(M.occurrences(d, state.cards, 3)); });
  events = events.filter(e => e.date >= today()).sort((a, b) => a.date < b.date ? -1 : 1).slice(0, 12);
  $('#timeline').innerHTML = events.length ? events.map(e =>
    '<div class="item"><div class="head"><div class="name">' + esc(e.name) + '</div><div class="amount">' + fmt(e.amount) + '</div></div>' +
    '<div class="sub">' + fmtDate(e.date) + (e.installment ? ' · parcela ' + e.installment : '') + (e.estimated ? ' · valor estimado' : '') + '</div></div>'
  ).join('') : '<div class="empty">Nada vencendo. Cadastre em Adicionar.</div>';

  const ours = state.debts.filter(d => d.owner !== 'terceiro' && d.status !== 'quitada');
  const third = state.debts.filter(d => d.owner === 'terceiro' && d.status !== 'quitada');
  const done = state.debts.filter(d => d.status === 'quitada');
  $('#debts-list').innerHTML = ours.length ? ours.map(d => debtItem(d, true)).join('') : '<div class="empty">Nenhuma dívida cadastrada.</div>';
  $('#third-list').innerHTML = third.length ? third.map(d => debtItem(d, false)).join('') : '<div class="empty">Nenhuma de terceiro.</div>';
  $('#done-list').innerHTML = done.length ? done.map(d => debtItem(d, false)).join('') : '<div class="empty">Nenhuma quitada ainda.</div>';

  const cats = M.byCategory(state);
  $('#by-category').innerHTML = cats.length ? cats.map(c =>
    '<div class="item"><div class="head"><div class="name">' + esc(c.category) + '</div><div class="amount">' + fmt(c.monthly) + '/mês</div></div></div>'
  ).join('') : '<div class="empty">Sem dívidas ainda.</div>';
  $('#history-list').innerHTML = (state.history || []).length
    ? state.history.slice(0, 30).map(h => '<div class="item"><div class="sub">' + fmtDate(h.date) + ' — ' + esc(h.text) + '</div></div>').join('')
    : '<div class="empty">Nada ainda.</div>';

  /* Ajustes */
  const sf = $('#settings-form');
  ['ceiling', 'reserve', 'fuelPerDay', 'maintenancePerDay', 'reserveFloor'].forEach(k => {
    if (document.activeElement !== sf.elements[k]) sf.elements[k].value = state.settings[k] != null ? String(state.settings[k]).replace('.', ',') : '';
  });
  const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  $('#workdays').innerHTML = dayNames.map((n, i) =>
    '<button type="button" data-day="' + i + '" class="' + ((state.settings.workDays || []).includes(i) ? 'selected' : '') + '">' + n + '</button>').join('');
  $('#password-warning').classList.toggle('hidden', passwordProtected);

  $('#cards-list').innerHTML = state.cards.length ? state.cards.map(c =>
    '<div class="item"><div class="head"><div class="name">' + esc(c.name) + '</div></div>' +
    '<div class="sub">Fecha dia ' + c.closingDay + ' · vence dia ' + c.dueDay + '</div>' +
    '<div class="actions"><button class="btn" data-edit-card="' + c.id + '">Editar</button>' +
    '<button class="btn danger" data-del-card="' + c.id + '">Apagar</button></div></div>'
  ).join('') : '<div class="empty">Nenhum cartão. Cadastre abaixo.</div>';
  $('#manual-card').innerHTML = state.cards.map(c => '<option value="' + c.id + '">' + esc(c.name) + ' (fecha ' + c.closingDay + ', vence ' + c.dueDay + ')</option>').join('');

  $('#incomes-list').innerHTML = state.incomes.length ? state.incomes.map(i => {
    const received = (i.receivedMonths || []).includes(M.monthKey(today()));
    return '<div class="item"><div class="head"><div class="name">' + esc(i.name) + '</div><div class="amount">' + fmt(i.amount) + '</div></div>' +
      '<div class="sub">Cai dia ' + i.day + (received ? ' · já caiu este mês ✓' : '') + '</div>' +
      '<div class="actions">' + (received ? '' : '<button class="btn primary" data-receive="' + i.id + '">Caiu</button>') +
      '<button class="btn danger" data-del-income="' + i.id + '">Apagar</button></div></div>';
  }).join('') : '<div class="empty">Nenhum salário cadastrado.</div>';

  bindDynamic();
}

function bindDynamic() {
  $$('[data-pay]').forEach(b => b.onclick = () => {
    const d = state.debts.find(x => x.id === b.dataset.pay);
    if (!d) return;
    let amount = M.round2(d.amount - (d.partialPaid || 0));
    let real = null;
    if (d.type === 'fixa' && d.variable) {
      const v = prompt('Valor real de ' + d.name + ' este mês (estimado ' + fmt(d.amount) + '):', String(d.amount).replace('.', ','));
      if (v == null) return;
      real = M.parseBRNumber(v);
      if (real == null || real < 0) { toast('Valor inválido.'); return; }
      amount = real;
    }
    const r = M.applyPayment(state, d.id, amount, today(), real);
    if (!r.ok) { toast(r.error); return; }
    toast(r.finished ? d.name + ' quitada! 🎉' : 'Pago: ' + d.name);
    changed();
  });
  $$('[data-partial]').forEach(b => b.onclick = () => {
    const d = state.debts.find(x => x.id === b.dataset.partial);
    const v = prompt('Pagou quanto de ' + d.name + '? (parcela ' + fmt(d.amount) + ')');
    if (v == null) return;
    const amount = M.parseBRNumber(v);
    if (amount == null || amount <= 0) { toast('Valor inválido.'); return; }
    const r = M.applyPayment(state, d.id, amount, today());
    if (!r.ok) { toast(r.error); return; }
    toast('Parcial registrado.');
    changed();
  });
  $$('[data-del]').forEach(b => b.onclick = () => {
    const d = state.debts.find(x => x.id === b.dataset.del);
    if (!confirm('Apagar ' + d.name + '? Fica registrado no histórico.')) return;
    state.history.unshift({ id: uid('h'), date: today(), text: 'Apagou a dívida ' + d.name + ' (' + fmt(d.amount) + ')' });
    state.debts = state.debts.filter(x => x.id !== d.id);
    changed();
  });
  $$('[data-edit-card]').forEach(b => b.onclick = () => {
    const c = state.cards.find(x => x.id === b.dataset.editCard);
    const closing = prompt('Fecha dia (1-31):', c.closingDay);
    if (closing == null) return;
    const due = prompt('Vence dia (1-31):', c.dueDay);
    if (due == null) return;
    c.closingDay = Math.min(31, Math.max(1, parseInt(closing, 10) || c.closingDay));
    c.dueDay = Math.min(31, Math.max(1, parseInt(due, 10) || c.dueDay));
    toast('Cartão atualizado — vencimentos recalculados.');
    changed();
  });
  $$('[data-del-card]').forEach(b => b.onclick = () => {
    if (!confirm('Apagar este cartão? As compras dele ficam sem cartão.')) return;
    state.cards = state.cards.filter(x => x.id !== b.dataset.delCard);
    changed();
  });
  $$('[data-receive]').forEach(b => b.onclick = () => {
    const i = state.incomes.find(x => x.id === b.dataset.receive);
    i.receivedMonths = i.receivedMonths || [];
    i.receivedMonths.push(M.monthKey(today()));
    state.settings.reserve = M.round2((state.settings.reserve || 0) + i.amount);
    state.history.unshift({ id: uid('h'), date: today(), text: i.name + ' caiu: ' + fmt(i.amount) });
    changed();
  });
  $$('[data-del-income]').forEach(b => b.onclick = () => {
    state.incomes = state.incomes.filter(x => x.id !== b.dataset.delIncome);
    changed();
  });
  $$('#workdays button').forEach(b => b.onclick = () => {
    const day = +b.dataset.day;
    const wd = state.settings.workDays || [1, 2, 3, 4, 5];
    state.settings.workDays = wd.includes(day) ? wd.filter(d => d !== day) : wd.concat(day).sort();
    changed();
  });
}

/* ---------- Navegação ---------- */
$$('.tab').forEach(t => t.onclick = () => {
  $$('.tab').forEach(x => x.classList.toggle('selected', x === t));
  $$('.screen').forEach(s => s.classList.toggle('hidden', s.id !== 'screen-' + t.dataset.screen));
  window.scrollTo(0, 0);
});

/* ---------- Senha ---------- */
$('#lock-btn').onclick = async () => {
  localStorage.setItem('dc-senha', $('#lock-password').value);
  const ok = await load(false);
  if (!ok) { $('#lock-error').textContent = 'Senha errada. Tenta de novo.'; localStorage.removeItem('dc-senha'); }
};

/* ---------- Faturamento ---------- */
$('#earn-btn').onclick = () => {
  const gross = M.parseBRNumber($('#earn-input').value);
  if (gross == null || gross < 0) { toast('Digite quanto faturou.'); return; }
  const costs = M.round2((state.settings.fuelPerDay || 0) + (state.settings.maintenancePerDay || 0));
  const net = M.round2(gross - costs);
  state.earnings.push({ id: uid('e'), date: today(), gross });
  state.settings.reserve = M.round2((state.settings.reserve || 0) + net);
  state.history.unshift({ id: uid('h'), date: today(), text: 'Faturou ' + fmt(gross) + ' bruto' + (costs ? ' (' + fmt(net) + ' líquido após custos)' : '') });
  $('#earn-input').value = '';
  toast('Registrado: ' + fmt(net) + ' guardado.');
  changed();
};

/* ---------- Adicionar: manual ---------- */
$$('.owner-btn').forEach(b => b.onclick = () => {
  manualOwner = b.dataset.owner;
  $$('.owner-btn').forEach(x => {
    x.classList.toggle('selected', x === b);
    x.classList.toggle('third', x === b && manualOwner === 'terceiro');
  });
});
$('#manual-type').onchange = e => {
  const isCard = e.target.value === 'cartao';
  $('#manual-card-wrap').classList.toggle('hidden', !isCard);
  $('#manual-purchase-wrap').classList.toggle('hidden', !isCard);
};
$('#manual-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  const amount = M.parseBRNumber(f.amount.value);
  if (amount == null || amount <= 0) { toast('Valor inválido.'); return; }
  const type = f.type.value;
  const debt = {
    id: uid('d'), name: f.name.value.trim(), category: f.category.value, type,
    amount, currentInstallment: Math.max(1, parseInt(f.currentInstallment.value, 10) || 1),
    totalInstallments: type === 'fixa' ? 1 : Math.max(1, parseInt(f.totalInstallments.value, 10) || 1),
    nextDue: f.nextDue.value || null, dueDay: f.nextDue.value ? +f.nextDue.value.slice(8, 10) : null,
    cardId: type === 'cartao' ? (f.cardId.value || null) : null,
    purchaseDate: type === 'cartao' ? (f.purchaseDate.value || today()) : null,
    variable: !!f.variable.checked, owner: manualOwner, status: 'ativa', partialPaid: 0,
    paidMonths: [], realValues: {}
  };
  if (type === 'cartao' && !debt.cardId) { toast('Cadastre o cartão em Ajustes primeiro.'); return; }
  if (!debt.nextDue && type !== 'cartao') { toast('Informe o próximo vencimento.'); return; }
  state.debts.push(debt);
  e.target.reset();
  toast('Dívida salva.');
  changed();
};

/* ---------- Adicionar: Colar banco ---------- */
$('#open-import').onclick = () => {
  $('#import-box').classList.toggle('hidden');
  $('#import-box').scrollIntoView({ behavior: 'smooth' });
};
$('#copy-prompt').onclick = async () => {
  try {
    await navigator.clipboard.writeText(M.PROMPT_IA);
    toast('Prompt copiado! Manda pra IA com os prints.');
  } catch (e) {
    $('#import-text').value = M.PROMPT_IA;
    $('#import-text').select();
    toast('Não consegui copiar sozinho — selecionei o prompt, copia na mão.');
  }
};
function renderPreview() {
  const box = $('#import-preview');
  if (!previewItems.length) { box.innerHTML = '<div class="empty">Nada reconhecido. Confira se colou a resposta inteira da IA.</div>'; return; }
  const oursTotal = M.round2(previewItems.filter(i => i.owner === 'nossa' && !i.duplicate).reduce((a, i) => a + (i.amount || 0), 0));
  box.innerHTML = '<h2>Confira antes de salvar</h2>' +
    '<p class="muted">Desmarque o que <b>não é de vocês</b>. Total mensal nosso: <b>' + fmt(oursTotal) + '</b></p>' +
    previewItems.map((i, idx) =>
      '<div class="item"><div class="head"><div class="name">' + esc(i.name) + '</div><div class="amount">' + fmt(i.amount || 0) + '</div></div>' +
      '<div class="sub">' + esc(i.category) + ' · ' + i.type + (i.totalInstallments > 1 ? ' · parcela ' + i.currentInstallment + '/' + i.totalInstallments : '') +
      (i.nextDue ? ' · vence ' + fmtDate(i.nextDue) : '') + (i.cardName ? ' · cartão ' + esc(i.cardName) : '') +
      (i.duplicate ? ' · <b>já existe — não entra de novo</b>' : '') + (i.amount == null ? ' · <b>sem valor no print</b>' : '') + '</div>' +
      '<div class="owner-toggle">' +
      '<button type="button" class="owner-btn' + (i.owner === 'nossa' ? ' selected' : '') + '" data-prev-owner="' + idx + ':nossa">É nossa</button>' +
      '<button type="button" class="owner-btn' + (i.owner === 'terceiro' ? ' selected third' : '') + '" data-prev-owner="' + idx + ':terceiro">Não é nossa</button>' +
      '</div></div>'
    ).join('') +
    '<button id="save-import" class="btn primary big">Salvar as conferidas</button>';
  $$('[data-prev-owner]').forEach(b => b.onclick = () => {
    const [idx, owner] = b.dataset.prevOwner.split(':');
    previewItems[+idx].owner = owner;
    renderPreview();
  });
  $('#save-import').onclick = () => {
    let saved = 0;
    previewItems.forEach(i => {
      if (i.duplicate || i.amount == null) return;
      let cardId = null;
      if (i.cardName) {
        let card = state.cards.find(c => c.name.toLowerCase() === i.cardName.toLowerCase());
        if (!card) {
          card = { id: uid('c'), name: i.cardName, closingDay: i.closingDay || 1, dueDay: i.dueDay || 10 };
          state.cards.push(card);
        }
        cardId = card.id;
      }
      state.debts.push({
        id: uid('d'), name: i.name, category: i.category, type: i.type, amount: i.amount,
        currentInstallment: i.currentInstallment, totalInstallments: i.totalInstallments,
        nextDue: i.nextDue, dueDay: i.dueDay || (i.nextDue ? +i.nextDue.slice(8, 10) : null),
        cardId, purchaseDate: i.type === 'cartao' ? today() : null,
        variable: i.type === 'fixa', owner: i.owner, status: 'ativa', partialPaid: 0, paidMonths: [], realValues: {}
      });
      saved++;
    });
    previewItems = [];
    $('#import-text').value = '';
    $('#import-preview').innerHTML = '';
    toast(saved + ' dívida(s) salva(s).');
    changed();
  };
}
$('#parse-import').onclick = () => {
  previewItems = M.parseImport($('#import-text').value)
    .map(i => Object.assign(i, { duplicate: M.isDuplicate(state, i) }));
  renderPreview();
};

/* ---------- Simulador ---------- */
$('#sim-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  const price = M.parseBRNumber(f.price.value);
  if (price == null || price <= 0) { toast('Preço inválido.'); return; }
  const r = M.simulate(state, today(), price, parseInt(f.installments.value, 10) || 1, f.firstDue.value || M.iso(M.addMonths(today(), 1, M.parseISO(today()).getDate())));
  $('#sim-result').innerHTML = '<div class="item"><div class="sub">Parcela: <b>' + fmt(r.monthly) + '/mês</b><br>' +
    'Meta hoje: ' + fmt(r.before) + '/dia → com a compra: <b>' + fmt(r.after) + '/dia</b> (teto ' + fmt(r.ceiling) + ')<br>' +
    (r.fits ? '✅ Cabe no teto.' : '⚠️ Não cabe: déficit de ' + fmt(r.deficitPerDay) + '/dia.') + '</div></div>';
};

/* ---------- Ajustes ---------- */
$('#settings-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  ['ceiling', 'reserve', 'fuelPerDay', 'maintenancePerDay', 'reserveFloor'].forEach(k => {
    const v = M.parseBRNumber(f[k].value);
    if (v != null && v >= 0) state.settings[k] = v;
  });
  toast('Ajustes salvos.');
  changed();
};
$('#card-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  state.cards.push({
    id: uid('c'), name: f.name.value.trim(),
    closingDay: Math.min(31, Math.max(1, parseInt(f.closingDay.value, 10) || 1)),
    dueDay: Math.min(31, Math.max(1, parseInt(f.dueDay.value, 10) || 1))
  });
  e.target.reset();
  toast('Cartão salvo.');
  changed();
};
$('#income-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  const amount = M.parseBRNumber(f.amount.value);
  if (amount == null || amount <= 0) { toast('Valor inválido.'); return; }
  state.incomes.push({ id: uid('i'), name: f.name.value.trim() || 'Salário', amount, day: Math.min(31, Math.max(1, parseInt(f.day.value, 10) || 1)), receivedMonths: [] });
  e.target.reset();
  toast('Salário salvo.');
  changed();
};
$('#export-btn').onclick = () => {
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), version, state }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'dividas-do-casal-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
};
$('#import-file').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  file.text().then(txt => {
    try {
      const data = JSON.parse(txt);
      const restored = data.state || data;
      if (!restored || !restored.settings || !Array.isArray(restored.debts)) throw new Error('formato');
      if (!confirm('Restaurar backup? Substitui os dados atuais dos dois aparelhos.')) return;
      state = Object.assign(M.emptyState(), restored);
      toast('Backup restaurado.');
      changed();
    } catch (err) { toast('Arquivo de backup inválido.'); }
  });
};

load(true);
