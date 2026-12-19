'use strict';
const M = window.Motor;
let state = M.emptyState();
let version = 0;
let passwordProtected = false;
let dirty = false;
let saveTimer = null;
let saving = false;
let saveQueued = false;
let previewItems = [];
let manualOwner = 'nossa';
const expandedGroups = new Set();
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const today = () => M.todayISO();
const fmt = v => {
  const n = Number(v) || 0;
  const parts = Math.abs(n).toFixed(2).split('.');
  return (n < 0 ? '-R$ ' : 'R$ ') + parts[0].replace(/\B(?=(\d{3})+$)/g, '.') + ',' + parts[1];
};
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
    if (data.state) { state = M.sanitizeState(data.state); }
    version = data.version || 0;
    dirty = false;
    $('#lock').classList.add('hidden');
    setSync('sincronizado ✓');
    render();
    return true;
  } catch (e) {
    const draft = localStorage.getItem('dc-rascunho');
    if (draft && !dirty) {
      try {
        const d = JSON.parse(draft);
        if (d && d.state) { state = M.sanitizeState(d.state); version = d.version || 0; dirty = true; render(); }
      } catch (err) { /* rascunho inválido é ignorado */ }
    }
    setSync(dirty ? 'sem conexão — alteração guardada neste aparelho' : 'sem conexão — tentando de novo');
    return false;
  }
}

function scheduleSave() {
  dirty = true;
  try { localStorage.setItem('dc-rascunho', JSON.stringify({ version, state })); } catch (e) { /* sem espaço */ }
  setSync('salvando…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}
async function save() {
  if (saving) { saveQueued = true; return; }
  saving = true;
  const sentVersion = version;
  const sentState = JSON.stringify(state);
  try {
    const r = await fetch('/api/state', {
      method: 'PUT', headers: headers(),
      body: JSON.stringify({ baseVersion: sentVersion, state: JSON.parse(sentState) })
    });
    const data = await r.json();
    if (r.status === 409) {
      /* Outro aparelho alterou: mantém a versão dele e reaplica só
         itens novos deste aparelho (ids que ele não tem), sem
         ressuscitar exclusões nem sobrescrever edições dele. */
      const local = state;
      const remote = M.sanitizeState(data.state);
      ['cards', 'debts', 'incomes'].forEach(k => {
        const ids = new Set(remote[k].map(x => x.id));
        local[k].forEach(x => { if (!ids.has(x.id)) remote[k].push(x); });
      });
      const histIds = new Set(remote.history.map(x => x.id));
      local.history.forEach(x => { if (!histIds.has(x.id)) remote.history.push(x); });
      state = remote;
      version = data.version || version;
      dirty = true;
      render();
      toast('O outro aparelho alterou agora. Juntei os itens novos dos dois — confira.');
      saveQueued = true;
      return;
    }
    if (r.status === 401) { $('#lock').classList.remove('hidden'); return; }
    if (!r.ok) throw new Error(data.error || 'erro');
    version = data.version;
    if (JSON.stringify(state) === sentState) {
      dirty = false;
      localStorage.removeItem('dc-rascunho');
      setSync('sincronizado ✓');
    } else {
      saveQueued = true;
    }
  } catch (e) {
    setSync('não salvou — sem conexão, guardado neste aparelho');
    setTimeout(() => { if (dirty) save(); }, 5000);
  } finally {
    saving = false;
    if (saveQueued) { saveQueued = false; setTimeout(save, 300); }
  }
}
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

/* Sincronização: polling curto + ao voltar para a aba */
setInterval(async () => {
  const editing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName || '');
  if (dirty || document.hidden || editing) return;
  try {
    const r = await fetch('/api/state', { headers: headers(), cache: 'no-store' });
    if (!r.ok) return;
    const data = await r.json();
    if (data.version !== version && data.state) {
      state = M.sanitizeState(data.state);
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
  else if (d.type === 'cartao_avista') parts.push('crédito à vista, sem parcela');
  else if (d.type === 'cartao_parcelado') parts.push('crédito parcelado ' + (d.currentInstallment || 1) + '/' + (d.totalInstallments || 1));
  else if (d.type === 'debito') parts.push('débito já pago — fora da meta');
  else if ((d.totalInstallments || 1) > 1) parts.push('parcela ' + (d.currentInstallment || 1) + '/' + (d.totalInstallments || 1));
  else parts.push('avulsa');
  const next = M.debtNextDue(d, state.cards);
  if (d.status === 'quitada') parts.push('quitada em ' + fmtDate(d.finishedAt));
  else if (next) parts.push('vence ' + fmtDate(next));
  const end = M.debtEndDate(d, state.cards);
  if (end && d.status !== 'quitada' && d.type !== 'fixa') parts.push('acaba ' + fmtDate(end));
  if (d.partialPaid) parts.push('já pagou ' + fmt(d.partialPaid) + ' desta parcela');
  if (d.cardId) {
    const c = state.cards.find(x => x.id === d.cardId);
    if (c) parts.push('cartão ' + c.name + (c.closingDay && c.dueDay ? ' (fecha ' + c.closingDay + ', vence ' + c.dueDay + ')' : ''));
  }
  return parts.join(' · ');
}
function debtItem(d, withActions) {
  const overdue = d.status !== 'quitada' && d.owner !== 'terceiro' && M.debtNextDue(d, state.cards) && M.debtNextDue(d, state.cards) < today();
  return '<div class="item' + (overdue ? ' overdue' : '') + '">' +
    '<div class="head"><div class="name">' + esc(d.name) + '</div><div class="amount">' + fmt(d.amount) + '</div></div>' +
    '<div class="sub">' + esc(d.category || 'Outros') + ' · ' + esc(debtSub(d)) + (overdue ? ' · <b>VENCIDA</b>' : '') + '</div>' +
    (withActions ? '<div class="actions">' +
      (d.owner !== 'terceiro' && d.status !== 'quitada'
        ? '<button class="btn primary" data-pay="' + d.id + '">Paguei</button>' +
          '<button class="btn" data-partial="' + d.id + '">Parcial</button>' +
          (d.type === 'fixa' ? '<button class="btn" data-real-value="' + d.id + '">Valor real</button>' : '') +
          '<button class="btn" data-edit-debt="' + d.id + '">Editar</button>'
        : '') +
      '<button class="btn danger" data-del="' + d.id + '">Apagar</button></div>' : '') +
    '</div>';
}

function dueBadge(date, todayStr) {
  if (!date) return '<span class="due-badge">SEM VENCIMENTO</span>';
  return '<span class="due-badge">📅 VENCE ' + date.slice(8, 10) + '/' + date.slice(5, 7) + '</span>' +
    '<span class="days-badge">◷ ' + esc(M.daysRemainingLabel(date, todayStr)) + '</span>';
}
function groupInitial(name) {
  const clean = String(name || '?').trim();
  return esc(clean.length <= 2 ? clean.toUpperCase() : clean.slice(0, 1).toUpperCase());
}
function cardGroupHtml(g, todayStr) {
  const open = expandedGroups.has(g.key);
  return '<article class="group-card' + (g.overdue ? ' overdue' : '') + '">' +
    '<div class="group-top"><div class="group-name"><span class="group-initial">' + groupInitial(g.name) + '</span>' + esc(g.name) + '</div>' +
    '<span class="item-count">▭ ' + g.itemCount + (g.itemCount === 1 ? ' item' : ' itens') + '</span></div>' +
    '<div class="group-total">' + fmt(g.total) + '</div>' +
    '<div class="due-row">' + dueBadge(g.dueDate, todayStr) +
    (g.closingDay ? '<span class="closing">fecha dia ' + g.closingDay + '</span>' : '') + '</div>' +
    '<div class="group-actions"><button type="button" class="btn" data-toggle-group="' + esc(g.key) + '" aria-expanded="' + open + '">' +
    (open ? 'Esconder itens' : 'Ver itens') + ' ›</button></div>' +
    (open ? '<div class="group-items">' + g.items.map(d => debtItem(d, true)).join('') + '</div>' : '') +
    '</article>';
}
function fixedBillHtml(b, todayStr) {
  const d = b.debt;
  const key = 'fixa|' + d.id;
  const open = expandedGroups.has(key);
  return '<article class="group-card' + (b.overdue ? ' overdue' : '') + '">' +
    '<div class="group-top"><div class="group-name"><span class="group-initial">' + groupInitial(d.name) + '</span>' + esc(d.name) + '</div>' +
    '<span class="item-count">todo mês</span></div>' +
    '<div class="group-total">' + fmt(b.total) + '</div>' +
    '<div class="due-row">' + dueBadge(b.dueDate, todayStr) +
    '<span class="closing">' + (b.estimated ? 'valor estimado' : 'valor do mês') + (d.variable ? ' · varia' : '') + '</span></div>' +
    '<div class="group-actions"><button type="button" class="btn primary" data-pay="' + d.id + '">Paguei</button>' +
    '<button type="button" class="btn" data-real-value="' + d.id + '">Valor real</button>' +
    '<button type="button" class="btn" data-toggle-group="' + esc(key) + '" aria-expanded="' + open + '">' + (open ? 'Esconder' : 'Detalhes') + ' ›</button></div>' +
    (open ? '<div class="group-items">' + debtItem(d, true) + '</div>' : '') +
    '</article>';
}
function renderGroups() {
  const todayStr = today();
  const groups = M.cardGroups(state, todayStr);
  const fixed = M.fixedBills(state, todayStr);
  const other = state.debts.filter(d => d.owner !== 'terceiro' && d.status !== 'quitada' && !M.isCardType(d.type) && d.type !== 'fixa' && !M.isDebitType(d.type));
  const cardsHtml = groups.length ? groups.map(g => cardGroupHtml(g, todayStr)).join('') : '<div class="empty">Nenhuma fatura de cartão. Cadastre em Adicionar.</div>';
  const fixedHtml = fixed.length ? fixed.map(b => fixedBillHtml(b, todayStr)).join('') : '<div class="empty">Nenhuma conta fixa. Água, luz e aluguel entram aqui.</div>';
  $('#home-cards').innerHTML = cardsHtml;
  $('#debts-cards').innerHTML = cardsHtml;
  $('#home-fixed').innerHTML = fixedHtml;
  $('#debts-fixed').innerHTML = fixedHtml;
  $('#cards-count').textContent = groups.length ? groups.length + (groups.length === 1 ? ' fatura' : ' faturas') : '';
  $('#home-other').innerHTML = other.length ? other.map(d => debtItem(d, true)).join('') : '';
  $('#home-other-wrap').classList.toggle('hidden', !other.length);
  return { groups, fixed, other };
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

  const grouped = renderGroups();
  const ours = grouped.other;
  $('#debts-list').innerHTML = ours.length ? ours.map(d => debtItem(d, true)).join('') : '<div class="empty">Nenhuma outra dívida.</div>';
  const third = state.debts.filter(d => d.owner === 'terceiro' && d.status !== 'quitada');
  const done = state.debts.filter(d => d.status === 'quitada');
  $('#third-list').innerHTML = third.length ? third.map(d => debtItem(d, true)).join('') : '<div class="empty">Nenhuma de terceiro.</div>';
  $('#done-list').innerHTML = done.length ? done.map(d => debtItem(d, true)).join('') : '<div class="empty">Nenhuma quitada ainda.</div>';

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
    '<div class="sub">' + (c.closingDay ? 'Fecha dia ' + c.closingDay : 'Fechamento não informado') + ' · ' + (c.dueDay ? 'vence dia ' + c.dueDay : 'vencimento não informado') + '</div>' +
    '<div class="actions"><button class="btn" data-edit-card="' + c.id + '">Editar</button>' +
    '<button class="btn danger" data-del-card="' + c.id + '">Apagar</button></div></div>'
  ).join('') : '<div class="empty">Nenhum cartão. Cadastre abaixo.</div>';
  $('#manual-card').innerHTML = state.cards.map(c => '<option value="' + c.id + '">' + esc(c.name) + (c.closingDay && c.dueDay ? ' (fecha ' + c.closingDay + ', vence ' + c.dueDay + ')' : '') + '</option>').join('');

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
  $$('[data-toggle-group]').forEach(b => b.onclick = () => {
    const key = b.dataset.toggleGroup;
    if (expandedGroups.has(key)) expandedGroups.delete(key); else expandedGroups.add(key);
    render();
  });
  $$('[data-real-value]').forEach(b => b.onclick = () => {
    const d = state.debts.find(x => x.id === b.dataset.realValue);
    if (!d) return;
    const current = M.fixedBills(state, today()).find(x => x.debt.id === d.id);
    const v = prompt('Valor real de ' + d.name + ' este mês:', String(current ? current.total : d.amount).replace('.', ','));
    if (v == null) return;
    const amount = M.parseBRNumber(v);
    if (amount == null || amount < 0) { toast('Valor inválido.'); return; }
    const r = M.setFixedRealValue(state, d.id, amount, today());
    if (!r.ok) { toast('Não consegui lançar o valor real.'); return; }
    toast('Valor real lançado só neste mês.');
    changed();
  });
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
  $$('[data-edit-debt]').forEach(b => b.onclick = () => {
    const d = state.debts.find(x => x.id === b.dataset.editDebt);
    if (!d) return;
    const name = prompt('Nome:', d.name);
    if (name == null || !name.trim()) return;
    const amount = M.parseBRNumber(prompt('Valor da parcela/mês:', String(d.amount).replace('.', ',')));
    if (amount == null || amount <= 0) { toast('Valor inválido.'); return; }
    const due = prompt('Próximo vencimento (dd/mm/aaaa):', d.nextDue ? fmtDate(d.nextDue) : '');
    if (due == null) return;
    const nextDue = due.trim() ? M.parseBRDate(due) : d.nextDue;
    if (due.trim() && !nextDue) { toast('Data inválida.'); return; }
    d.name = name.trim();
    d.amount = amount;
    if (nextDue) { d.nextDue = nextDue; d.dueDay = +nextDue.slice(8, 10); }
    toast('Dívida atualizada.');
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
    const card = state.cards.find(x => x.id === b.dataset.delCard);
    if (!confirm('Apagar este cartão? As compras dele ficam com o vencimento atual, sem cartão.')) return;
    state.debts.forEach(d => {
      if (d.cardId === b.dataset.delCard) {
        if (!d.nextDue) d.nextDue = M.debtNextDue(d, state.cards, today());
        d.dueDay = d.dueDay || (card && card.dueDay) || null;
        d.cardId = null;
      }
    });
    state.cards = state.cards.filter(x => x.id !== b.dataset.delCard);
    state.history.unshift({ id: uid('h'), date: today(), text: 'Apagou o cartão ' + (card ? card.name : '') });
    changed();
  });
  $$('[data-receive]').forEach(b => b.onclick = () => {
    const i = state.incomes.find(x => x.id === b.dataset.receive);
    i.receivedMonths = i.receivedMonths || [];
    if (i.receivedMonths.includes(M.monthKey(today()))) return;
    i.receivedMonths.push(M.monthKey(today()));
    state.settings.reserve = M.round2((state.settings.reserve || 0) + i.amount);
    state.history.unshift({ id: uid('h'), date: today(), text: i.name + ' caiu: ' + fmt(i.amount) });
    changed();
  });
  $$('[data-del-income]').forEach(b => b.onclick = () => {
    const i = state.incomes.find(x => x.id === b.dataset.delIncome);
    if (!confirm('Apagar o salário ' + (i ? i.name : '') + '?')) return;
    state.incomes = state.incomes.filter(x => x.id !== b.dataset.delIncome);
    changed();
  });
  $$('#workdays button').forEach(b => b.onclick = () => {
    const day = +b.dataset.day;
    const wd = state.settings.workDays || [1, 2, 3, 4, 5];
    const next = wd.includes(day) ? wd.filter(d => d !== day) : wd.concat(day).sort();
    if (!next.length) { toast('Precisa de pelo menos um dia de trabalho.'); return; }
    state.settings.workDays = next;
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
async function tryLock() {
  if (!$('#lock-password').value) { $('#lock-error').textContent = 'Digite a senha.'; return; }
  localStorage.setItem('dc-senha', $('#lock-password').value);
  const ok = await load(false);
  if (!ok) { $('#lock-error').textContent = 'Senha errada ou sem conexão. Tenta de novo.'; localStorage.removeItem('dc-senha'); }
}
$('#lock-btn').onclick = tryLock;
$('#lock-password').addEventListener('keydown', e => { if (e.key === 'Enter') tryLock(); });

/* ---------- Faturamento ---------- */
let earnBusy = false;
$('#earn-btn').onclick = () => {
  if (earnBusy) return;
  const gross = M.parseBRNumber($('#earn-input').value);
  if (gross == null || gross < 0) { toast('Digite quanto faturou.'); return; }
  earnBusy = true;
  setTimeout(() => { earnBusy = false; }, 1200);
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
$('#open-manual').onclick = () => {
  const form = $('#manual-form');
  form.classList.toggle('hidden');
  $('#open-manual').setAttribute('aria-expanded', String(!form.classList.contains('hidden')));
  if (!form.classList.contains('hidden')) form.scrollIntoView({ behavior: 'smooth' });
};
$$('#manual-form .owner-btn').forEach(b => b.onclick = () => {
  manualOwner = b.dataset.owner;
  $$('#manual-form .owner-btn').forEach(x => {
    x.classList.toggle('selected', x === b);
    x.classList.toggle('third', x === b && manualOwner === 'terceiro');
  });
});
function syncManualType() {
  const type = $('#manual-type').value;
  const isCard = M.isCardType(type);
  const hasInstallments = type === 'cartao_parcelado' || type === 'parcelada';
  $('#manual-card-wrap').classList.toggle('hidden', !isCard);
  $('#manual-purchase-wrap').classList.toggle('hidden', !isCard);
  $('#manual-installments-wrap').classList.toggle('hidden', !hasInstallments);
  $('#manual-variable-wrap').classList.toggle('hidden', type !== 'fixa');
  $('#manual-debit-warning').classList.toggle('hidden', type !== 'debito');
  $('#manual-submit').textContent = type === 'debito' ? 'Entendi — não salvar como dívida' : 'Salvar dívida';
}
$('#manual-type').onchange = syncManualType;
syncManualType();
$('#manual-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  const amount = M.parseBRNumber(f.amount.value);
  if (!f.name.value.trim()) { toast('Informe o nome.'); return; }
  if (amount == null || amount <= 0) { toast('Valor inválido.'); return; }
  const type = f.type.value;
  if (type === 'debito') {
    toast('Débito não foi salvo como dívida: já saiu da conta e fica fora da meta.');
    e.target.reset();
    syncManualType();
    return;
  }
  const hasInstallments = type === 'cartao_parcelado' || type === 'parcelada';
  const curI = hasInstallments ? Math.max(1, parseInt(f.currentInstallment.value, 10) || 1) : 1;
  const totI = hasInstallments ? Math.max(1, parseInt(f.totalInstallments.value, 10) || 1) : 1;
  if (curI > totI) { toast('Parcela atual maior que o total.'); return; }
  if (type === 'cartao_parcelado' && totI < 2) { toast('Cartão parcelado precisa de pelo menos 2 parcelas.'); return; }
  const debt = {
    id: uid('d'), name: f.name.value.trim(), category: f.category.value, type,
    amount, currentInstallment: curI, totalInstallments: totI,
    nextDue: f.nextDue.value || null, dueDay: f.nextDue.value ? +f.nextDue.value.slice(8, 10) : null,
    cardId: M.isCardType(type) ? (f.cardId.value || null) : null,
    purchaseDate: M.isCardType(type) ? (f.purchaseDate.value || today()) : null,
    variable: type === 'fixa' && !!f.variable.checked, owner: manualOwner, status: 'ativa', partialPaid: 0,
    paidMonths: [], realValues: {}
  };
  if (M.isCardType(type) && !debt.cardId) { toast('Cadastre o cartão em Ajustes primeiro.'); return; }
  if (!debt.nextDue && !M.isCardType(type)) { toast('Informe o próximo vencimento.'); return; }
  if (M.isDuplicate(state, debt) && !confirm('Já existe dívida igual. Salvar mesmo assim?')) return;
  state.debts.push(debt);
  e.target.reset();
  syncManualType();
  toast('Dívida salva.');
  changed();
};

/* ---------- Adicionar: Colar banco ---------- */
$('#open-import').onclick = () => {
  const box = $('#import-box');
  box.classList.toggle('hidden');
  $('#open-import').setAttribute('aria-expanded', String(!box.classList.contains('hidden')));
  if (!box.classList.contains('hidden')) box.scrollIntoView({ behavior: 'smooth' });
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
const PREVIEW_TYPES = [
  ['', 'Escolha o tipo — o print não deixou claro'],
  ['fixa', 'Conta fixa mensal (água, luz, aluguel…)'],
  ['cartao_parcelado', 'Cartão de crédito parcelado'],
  ['cartao_avista', 'Cartão de crédito à vista (sem parcela)'],
  ['parcelada', 'Parcelada fora do cartão'],
  ['avulsa', 'Avulsa / uma vez'],
  ['debito', 'Débito — já saiu da conta, fora da meta']
];
function previewTypeLabel(type) {
  const found = PREVIEW_TYPES.find(x => x[0] === type);
  return found ? found[1] : 'Tipo não informado';
}
function renderPreview() {
  const box = $('#import-preview');
  if (!previewItems.length) { box.innerHTML = '<div class="empty">Nada reconhecido. Confira se colou a resposta inteira da IA.</div>'; return; }
  const totals = M.previewTotals(previewItems);
  box.innerHTML = '<h2>Confira antes de salvar (' + previewItems.length + ')</h2>' +
    '<p class="muted">Todas já vêm como <b>É nossa</b> — só aperte <b>Não é nossa</b> nas de terceiro. ' +
    'Confira o <b>tipo</b> de cada uma. Total mensal nosso: <b>' + fmt(totals.ours) + '</b>' +
    (totals.debit ? ' · débito fora da meta: <b>' + fmt(totals.debit) + '</b>' : '') +
    (totals.skipped ? ' · ' + totals.skipped + ' não entra(m) como dívida' : '') + '</p>' +
    previewItems.map((i, idx) => {
      const isDebit = M.isDebitType(i.type);
      return '<div class="item' + (isDebit ? ' preview-debit' : '') + '">' +
      '<div class="head"><div class="name">' + esc(i.name) + '</div><div class="amount">' + fmt(i.amount || 0) + '</div></div>' +
      '<div class="sub">' + esc(i.category) + ' · ' + esc(previewTypeLabel(i.type)) +
      (i.totalInstallments > 1 ? ' · parcela ' + i.currentInstallment + '/' + i.totalInstallments : '') +
      (i.nextDue ? ' · vence ' + fmtDate(i.nextDue) : (i.dueDay ? ' · vence dia ' + i.dueDay : ' · <b>sem vencimento no print</b>')) +
      (i.cardName ? ' · cartão ' + esc(i.cardName) + (i.closingDay ? ' (fecha ' + i.closingDay + ')' : '') : '') +
      (i.duplicate ? ' · <b>já existe — não entra de novo</b>' : '') + '</div>' +
      (isDebit ? '<div class="debit-note">Débito: já saiu da conta. Não é dívida, não é fatura e fica fora do total e da meta. Por padrão, não será salvo.</div>' : '') +
      (i.needsTypeReview ? '<div class="debit-note">O print não deixou o tipo claro. Confira abaixo antes de salvar — nada foi adivinhado.</div>' : '') +
      '<label class="preview-type">Tipo<select data-prev-type="' + idx + '">' +
        PREVIEW_TYPES.map(([value, label]) => '<option value="' + value + '"' + (i.type === value ? ' selected' : '') + '>' + esc(label) + '</option>').join('') +
      '</select></label>' +
      (M.isCardType(i.type) ? '<label>Nome do cartão<input data-prev-card="' + idx + '" value="' + esc(i.cardName || '') + '" placeholder="Ex.: Nubank"></label>' : '') +
      (i.amount == null ? '<label>Valor da parcela<input inputmode="decimal" data-prev-amount="' + idx + '" placeholder="Ex.: 99,90"></label>' : '') +
      (!i.nextDue && !i.dueDay && !isDebit ? '<label>Próximo vencimento<input type="date" data-prev-due="' + idx + '"></label>' : '') +
      (isDebit
        ? '<button type="button" class="btn include-btn" data-prev-include="' + idx + '">' + (i.include ? 'Salvar como débito separado (fora da meta)' : 'Descartado — não salvar como dívida') + '</button>'
        : '<div class="owner-toggle">' +
          '<button type="button" class="owner-btn' + (i.owner === 'nossa' ? ' selected' : '') + '" data-prev-owner="' + idx + ':nossa">É nossa</button>' +
          '<button type="button" class="owner-btn' + (i.owner === 'terceiro' ? ' selected third' : '') + '" data-prev-owner="' + idx + ':terceiro">Não é nossa</button>' +
          '</div>' +
          '<button type="button" class="btn include-btn" data-prev-include="' + idx + '">' + (i.include ? 'Vai salvar — toque para descartar' : 'Descartado — toque para salvar') + '</button>') +
      '</div>';
    }).join('') +
    '<button id="save-import" class="btn primary big">Salvar as conferidas</button>';
  $$('[data-prev-owner]').forEach(b => b.onclick = () => {
    const [idx, owner] = b.dataset.prevOwner.split(':');
    previewItems[+idx].owner = owner;
    renderPreview();
  });
  $$('[data-prev-type]').forEach(sel => sel.onchange = () => {
    const i = previewItems[+sel.dataset.prevType];
    i.type = sel.value;
    i.needsTypeReview = !i.type || (i.type === 'fixa' && !!i.cardName);
    i.include = !!i.type && !M.isDebitType(i.type);
    if (i.type === 'cartao_avista' || i.type === 'fixa' || i.type === 'debito' || i.type === 'avulsa') {
      i.currentInstallment = 1; i.totalInstallments = 1;
    }
    renderPreview();
  });
  $$('[data-prev-include]').forEach(b => b.onclick = () => {
    const i = previewItems[+b.dataset.prevInclude];
    i.include = !i.include;
    renderPreview();
  });
  $$('[data-prev-card]').forEach(inp => inp.oninput = () => {
    previewItems[+inp.dataset.prevCard].cardName = inp.value.trim() || null;
  });
  $$('[data-prev-amount]').forEach(inp => inp.oninput = () => {
    previewItems[+inp.dataset.prevAmount].amount = M.parseBRNumber(inp.value);
  });
  $$('[data-prev-due]').forEach(inp => inp.onchange = () => {
    const i = previewItems[+inp.dataset.prevDue];
    i.nextDue = inp.value || null;
    i.dueDay = inp.value ? +inp.value.slice(8, 10) : null;
  });
  $('#save-import').onclick = () => {
    let saved = 0, skippedNow = 0, debitsKept = 0;
    previewItems.forEach(i => {
      if (!i.include || i.duplicate || i.amount == null || i.amount <= 0 || !i.type) { skippedNow++; return; }
      let cardId = null;
      const cardName = M.isCardType(i.type) ? M.cleanName(i.cardName || '') : '';
      if (cardName && /[a-z0-9]/i.test(cardName)) {
        let card = state.cards.find(c => M.normalizeText(c.name) === M.normalizeText(cardName));
        if (!card) {
          card = { id: uid('c'), name: cardName, closingDay: i.closingDay || null, dueDay: i.dueDay || (i.nextDue ? +i.nextDue.slice(8, 10) : null) };
          state.cards.push(card);
        } else {
          if (!card.closingDay && i.closingDay) card.closingDay = i.closingDay;
          if (!card.dueDay && (i.dueDay || i.nextDue)) card.dueDay = i.dueDay || +i.nextDue.slice(8, 10);
        }
        cardId = card.id;
      }
      const dueDay = i.dueDay || (i.nextDue ? +i.nextDue.slice(8, 10) : null);
      const nextDue = i.nextDue || M.nextDueFromDay(dueDay, today());
      state.debts.push({
        id: uid('d'), name: i.name, category: i.category, type: i.type, amount: i.amount,
        currentInstallment: i.currentInstallment, totalInstallments: i.totalInstallments,
        nextDue, dueDay,
        cardId, purchaseDate: null,
        variable: i.type === 'fixa', owner: i.owner, status: M.isDebitType(i.type) ? 'quitada' : 'ativa',
        finishedAt: M.isDebitType(i.type) ? today() : undefined,
        partialPaid: 0, paidMonths: [], realValues: {}
      });
      if (M.isDebitType(i.type)) debitsKept++; else saved++;
    });
    previewItems = [];
    $('#import-text').value = '';
    $('#import-preview').innerHTML = '';
    toast(saved + ' dívida(s) salva(s)' +
      (debitsKept ? ' · ' + debitsKept + ' débito(s) guardado(s) fora da meta' : '') +
      (skippedNow ? ' · ' + skippedNow + ' pulada(s)' : '') + '.');
    changed();
  };
}
$('#parse-import').onclick = () => {
  previewItems = M.preparePreviewItems(state, M.parseImport($('#import-text').value));
  renderPreview();
  $('#import-preview').scrollIntoView({ behavior: 'smooth' });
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
  let invalid = false;
  ['ceiling', 'reserve', 'fuelPerDay', 'maintenancePerDay', 'reserveFloor'].forEach(k => {
    if (!f[k].value.trim()) return;
    const v = M.parseBRNumber(f[k].value);
    if (v == null || (k !== 'reserve' && v < 0)) { invalid = true; return; }
    state.settings[k] = v;
  });
  if (invalid) { toast('Tem valor inválido nos ajustes — confira.'); return; }
  if (!(state.settings.ceiling > 0)) { toast('O teto precisa ser maior que zero.'); return; }
  toast('Ajustes salvos.');
  changed();
};
$('#card-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  const name = M.cleanName(f.name.value);
  const closingDay = M.validDay(f.closingDay.value);
  const dueDay = M.validDay(f.dueDay.value);
  if (!name || !/[a-z0-9]/i.test(name)) { toast('Nome do cartão inválido.'); return; }
  if (!closingDay || !dueDay) { toast('Fechamento e vencimento são dias de 1 a 31.'); return; }
  if (state.cards.some(c => M.normalizeText(c.name) === M.normalizeText(name))) { toast('Esse cartão já existe — edite ele na lista.'); return; }
  state.cards.push({ id: uid('c'), name, closingDay, dueDay });
  e.target.reset();
  toast('Cartão salvo.');
  changed();
};
$('#income-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  const amount = M.parseBRNumber(f.amount.value);
  if (amount == null || amount <= 0) { toast('Valor inválido.'); return; }
  const day = M.validDay(f.day.value);
  if (!day) { toast('Dia do salário é de 1 a 31.'); return; }
  state.incomes.push({ id: uid('i'), name: f.name.value.trim() || 'Salário', amount, day, receivedMonths: [] });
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
      if (!restored || typeof restored !== 'object' || !Array.isArray(restored.debts)) throw new Error('formato');
      if (!confirm('Restaurar backup? Substitui os dados atuais dos dois aparelhos.')) return;
      state = M.sanitizeState(restored);
      toast('Backup restaurado.');
      changed();
    } catch (err) { toast('Arquivo de backup inválido.'); }
    e.target.value = '';
  });
};

load(true);
