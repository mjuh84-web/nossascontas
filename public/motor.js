/* Dívidas do Casal — motor puro (navegador + testes Node) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Motor = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';
  const cents = v => Math.round((Number(v) || 0) * 100);
  const money = c => c / 100;
  const round2 = v => Math.round((Number(v) || 0) * 100) / 100;

  function parseISO(s) {
    if (!s) return null;
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  function iso(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function todayISO(now) { return iso(now || new Date()); }
  function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function clampDay(y, m, day) { return Math.min(Math.max(1, day || 1), daysInMonth(y, m)); }
  function dateFromDay(y, m, day) { return new Date(y, m, clampDay(y, m, day)); }
  function addMonths(date, n, day) {
    const d = parseISO(typeof date === 'string' ? date : iso(date));
    const total = d.getFullYear() * 12 + d.getMonth() + n;
    const y = Math.floor(total / 12), m = total % 12;
    return dateFromDay(y, m, day || d.getDate());
  }
  function diffDays(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
  function monthKey(dateStr) { return String(dateStr).slice(0, 7); }

  function emptyState() {
    return {
      settings: { ceiling: 150, workDays: [1, 2, 3, 4, 5], fuelPerDay: 0, maintenancePerDay: 0, reserve: 0, reserveFloor: 0 },
      cards: [], debts: [], incomes: [], payments: [], earnings: [], history: []
    };
  }

  /* Primeira fatura de uma compra no cartão.
     Compra até o fechamento entra na fatura que fecha neste mês;
     depois do fechamento, só na do mês seguinte. */
  function invoiceDueDate(purchaseISO, closingDay, dueDay) {
    const p = parseISO(purchaseISO);
    let closeY = p.getFullYear(), closeM = p.getMonth();
    if (p.getDate() > clampDay(closeY, closeM, closingDay)) {
      const n = addMonths(p, 1, 1); closeY = n.getFullYear(); closeM = n.getMonth();
    }
    let due = dateFromDay(closeY, closeM, dueDay);
    if (due <= dateFromDay(closeY, closeM, closingDay)) due = addMonths(due, 1, dueDay);
    return iso(due);
  }

  function debtNextDue(debt, cards) {
    if (debt.type === 'cartao' && debt.cardId && debt.purchaseDate) {
      const card = (cards || []).find(c => c.id === debt.cardId);
      if (card) {
        const first = invoiceDueDate(debt.purchaseDate, card.closingDay, card.dueDay);
        return iso(addMonths(first, (debt.currentInstallment || 1) - 1, card.dueDay));
      }
    }
    return debt.nextDue || null;
  }
  function debtDueDay(debt, cards) {
    if (debt.type === 'cartao' && debt.cardId) {
      const card = (cards || []).find(c => c.id === debt.cardId);
      if (card) return card.dueDay;
    }
    return debt.dueDay || (debt.nextDue ? +debt.nextDue.slice(8, 10) : 1);
  }
  function debtEndDate(debt, cards) {
    const next = debtNextDue(debt, cards);
    if (!next) return null;
    if (debt.type === 'fixa') return null;
    const remaining = Math.max(1, (debt.totalInstallments || 1) - (debt.currentInstallment || 1) + 1);
    return iso(addMonths(next, remaining - 1, debtDueDay(debt, cards)));
  }
  function debtRemainingTotal(debt) {
    if (debt.type === 'fixa') return round2(debt.amount || 0);
    const remaining = Math.max(0, (debt.totalInstallments || 1) - (debt.currentInstallment || 1) + 1);
    return round2((debt.amount || 0) * remaining - (debt.partialPaid || 0));
  }

  /* Ocorrências futuras (vencimentos) de uma dívida nossa e ativa. */
  function occurrences(debt, cards, horizonMonths) {
    if (debt.owner === 'terceiro' || debt.status === 'quitada') return [];
    const next = debtNextDue(debt, cards);
    if (!next) return [];
    const day = debtDueDay(debt, cards);
    const out = [];
    if (debt.type === 'fixa') {
      const n = horizonMonths || 12;
      for (let i = 0; i < n; i++) {
        const d = iso(addMonths(next, i, day));
        const mk = monthKey(d);
        if ((debt.paidMonths || []).includes(mk)) continue;
        const real = debt.realValues && debt.realValues[mk];
        out.push({ debtId: debt.id, name: debt.name, category: debt.category || 'Outros', date: d, amount: round2(real != null ? real : debt.amount), installment: null, estimated: real == null && !!debt.variable });
      }
    } else {
      const total = debt.totalInstallments || 1, cur = debt.currentInstallment || 1;
      for (let i = cur; i <= total; i++) {
        const d = iso(addMonths(next, i - cur, day));
        let amount = debt.amount || 0;
        if (i === cur && debt.partialPaid) amount = Math.max(0, amount - debt.partialPaid);
        out.push({ debtId: debt.id, name: debt.name, category: debt.category || 'Outros', date: d, amount: round2(amount), installment: i + '/' + total, estimated: false });
      }
    }
    return out;
  }

  function incomeOccurrences(income, fromISO, horizonMonths) {
    const out = [];
    const from = parseISO(fromISO);
    for (let i = 0; i < (horizonMonths || 12); i++) {
      const base = addMonths(from, i, 1);
      const d = dateFromDay(base.getFullYear(), base.getMonth(), income.day || 1);
      const ds = iso(d);
      if (ds < fromISO && i === 0) continue;
      if ((income.receivedMonths || []).includes(monthKey(ds))) continue;
      out.push({ incomeId: income.id, name: income.name, date: ds, amount: round2(income.amount) });
    }
    return out;
  }

  function workdaysBetween(fromISO, toISO, workDays) {
    if (toISO < fromISO) return 1;
    let count = 0;
    const d = parseISO(fromISO), end = parseISO(toISO);
    while (d <= end) {
      if ((workDays || [1, 2, 3, 4, 5]).includes(d.getDay())) count++;
      d.setDate(d.getDate() + 1);
    }
    return Math.max(1, count);
  }

  /* Meta diária por janela: para cada vencimento futuro, quanto precisa
     guardar por dia de trabalho até lá; a meta é a maior dessas janelas.
     Sobra de uma janela adianta a seguinte porque a conta é acumulada. */
  function computeMeta(state, today, extraEvents) {
    const s = state.settings || {};
    const ceiling = s.ceiling != null ? s.ceiling : 150;
    const costs = round2((s.fuelPerDay || 0) + (s.maintenancePerDay || 0));
    const usableReserve = Math.max(0, round2((s.reserve || 0) - (s.reserveFloor || 0)));
    let events = [];
    (state.debts || []).forEach(d => { events = events.concat(occurrences(d, state.cards, 12)); });
    if (extraEvents) events = events.concat(extraEvents);
    events.sort((a, b) => a.date < b.date ? -1 : 1);
    let incomes = [];
    (state.incomes || []).forEach(i => { incomes = incomes.concat(incomeOccurrences(i, today, 12)); });

    const horizon = iso(addMonths(today, 3, parseISO(today).getDate()));
    const windows = [];
    let cumDue = 0;
    const byDate = {};
    events.filter(e => e.date <= horizon).forEach(e => { byDate[e.date] = round2((byDate[e.date] || 0) + e.amount); });
    Object.keys(byDate).sort().forEach(date => {
      cumDue = round2(cumDue + byDate[date]);
      const incomeBy = round2(incomes.filter(i => i.date <= date).reduce((a, i) => a + i.amount, 0));
      const needNet = round2(cumDue - usableReserve - incomeBy);
      const wd = workdaysBetween(today, date, s.workDays);
      const netPerDay = needNet > 0 ? needNet / wd : 0;
      const grossPerDay = needNet > 0 ? round2(netPerDay + costs) : 0;
      windows.push({ date, dueThatDay: byDate[date], cumDue, incomeBy, needNet, workdays: wd, grossPerDay });
    });
    const worst = windows.reduce((a, w) => (!a || w.grossPerDay > a.grossPerDay) ? w : a, null);
    const targetGross = worst ? worst.grossPerDay : 0;
    const deficitPerDay = round2(Math.max(0, targetGross - ceiling));
    const overdue = events.filter(e => e.date < today);
    const next = events.find(e => e.date >= today) || null;
    return {
      targetGross, ceiling, costs, usableReserve, deficitPerDay,
      deficitTotal: worst ? round2(deficitPerDay * worst.workdays) : 0,
      worstWindow: worst, windows, overdue, nextEvent: next,
      todayIsWorkday: (s.workDays || [1, 2, 3, 4, 5]).includes(parseISO(today).getDay())
    };
  }

  function monthTotals(state, today) {
    let events = [];
    (state.debts || []).forEach(d => { events = events.concat(occurrences(d, state.cards, 3)); });
    const mk = monthKey(today);
    const nextMk = monthKey(iso(addMonths(today, 1, 1)));
    const sum = k => round2(events.filter(e => monthKey(e.date) === k).reduce((a, e) => a + e.amount, 0));
    return { thisMonth: sum(mk), nextMonth: sum(nextMk) };
  }
  function totalDebts(state) {
    return round2((state.debts || []).filter(d => d.owner !== 'terceiro' && d.status !== 'quitada' && d.type !== 'fixa')
      .reduce((a, d) => a + debtRemainingTotal(d), 0));
  }
  function byCategory(state) {
    const map = {};
    (state.debts || []).filter(d => d.owner !== 'terceiro' && d.status !== 'quitada').forEach(d => {
      const k = d.category || 'Outros';
      map[k] = round2((map[k] || 0) + (d.amount || 0));
    });
    return Object.keys(map).map(k => ({ category: k, monthly: map[k] })).sort((a, b) => b.monthly - a.monthly);
  }

  /* Pagamento: parcial acumula; ao completar a parcela, avança;
     última parcela paga quita e sai da fila. Fixa marca o mês pago
     pelo valor real informado, sem quebrar a estimativa seguinte. */
  function applyPayment(state, debtId, amount, dateISO, realValue) {
    const debt = (state.debts || []).find(d => d.id === debtId);
    if (!debt || debt.owner === 'terceiro' || debt.status === 'quitada') return { ok: false, error: 'Dívida não pagável.' };
    const pay = round2(amount);
    if (!(pay > 0)) return { ok: false, error: 'Valor inválido.' };
    state.payments = state.payments || [];
    state.history = state.history || [];
    if (debt.type === 'fixa') {
      const next = debtNextDue(debt, state.cards);
      const mk = monthKey(next);
      debt.paidMonths = debt.paidMonths || [];
      debt.realValues = debt.realValues || {};
      if (realValue != null) debt.realValues[mk] = round2(realValue);
      if (!debt.paidMonths.includes(mk)) debt.paidMonths.push(mk);
      debt.nextDue = iso(addMonths(next, 1, debtDueDay(debt, state.cards)));
    } else {
      let remaining = pay;
      debt.partialPaid = round2((debt.partialPaid || 0) + remaining);
      while (debt.partialPaid >= round2(debt.amount) && debt.currentInstallment <= (debt.totalInstallments || 1)) {
        debt.partialPaid = round2(debt.partialPaid - debt.amount);
        debt.currentInstallment = (debt.currentInstallment || 1) + 1;
        if (debt.currentInstallment > (debt.totalInstallments || 1)) {
          debt.status = 'quitada';
          debt.finishedAt = dateISO;
          debt.currentInstallment = debt.totalInstallments || 1;
          debt.partialPaid = 0;
          break;
        }
        if (debt.type !== 'cartao') debt.nextDue = iso(addMonths(debt.nextDue || dateISO, 1, debtDueDay(debt, state.cards)));
        /* cartão: nextDue é derivado de compra+fechamento+parcela atual */
      }
    }
    state.settings.reserve = round2((state.settings.reserve || 0) - pay);
    state.payments.push({ id: 'p' + Date.now() + Math.random().toString(36).slice(2, 7), debtId, date: dateISO, amount: pay });
    state.history.unshift({ id: 'h' + Date.now() + Math.random().toString(36).slice(2, 7), date: dateISO, text: 'Pagou ' + debt.name + ': R$ ' + pay.toFixed(2).replace('.', ',') + (debt.status === 'quitada' ? ' — quitada' : '') });
    return { ok: true, finished: debt.status === 'quitada' };
  }

  function simulate(state, today, price, installments, firstDueISO) {
    const n = Math.max(1, installments || 1);
    const monthly = round2(price / n);
    const extra = [];
    for (let i = 0; i < n; i++) {
      extra.push({ debtId: 'sim', name: 'Simulação', category: 'Simulação', date: iso(addMonths(firstDueISO, i, parseISO(firstDueISO).getDate())), amount: monthly, installment: (i + 1) + '/' + n });
    }
    const before = computeMeta(state, today);
    const after = computeMeta(state, today, extra);
    return { monthly, before: before.targetGross, after: after.targetGross, ceiling: after.ceiling, fits: after.targetGross <= after.ceiling, deficitPerDay: after.deficitPerDay };
  }

  /* ---------- Importação via IA ---------- */
  const PROMPT_IA = [
    'Você vai ler prints de banco/cartão e devolver SOMENTE blocos neste formato, um por dívida, separados por uma linha com --- .',
    'Não escreva explicação, título nem texto fora dos blocos. Não invente valor, data ou parcela que não estiver no print: deixe o campo vazio.',
    'Capture TUDO que aparecer no print, mesmo que pareça de outra pessoa.',
    '',
    'NOME: nome da dívida ou compra',
    'CATEGORIA: Moradia, Transporte, Cartão, Alimentação, Saúde, Educação ou Outros',
    'TIPO: parcelada, fixa, cartao ou avulsa',
    'VALOR_PARCELA: valor de cada parcela ou do mês, só número, ex.: 299,90',
    'PARCELA_ATUAL: número da parcela atual, ex.: 3',
    'TOTAL_PARCELAS: total de parcelas, ex.: 10',
    'VENCIMENTO_DIA: dia do mês que vence, ex.: 15',
    'PROXIMO_VENCIMENTO: data no formato dd/mm/aaaa',
    'CARTAO: nome do cartão, se for compra no cartão',
    'FECHAMENTO_DIA: dia de fechamento do cartão, se aparecer',
    '---'
  ].join('\n');

  function parseBRNumber(v) {
    if (v == null) return null;
    let s = String(v).replace(/R\$\s*/gi, '').trim();
    if (!s) return null;
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(',', '.');
    const n = parseFloat(s);
    return isNaN(n) ? null : round2(n);
  }
  function parseBRDate(v) {
    const m = String(v || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!m) return null;
    const d = dateFromDay(+m[3], +m[2] - 1, +m[1]);
    return iso(d);
  }
  function parseImport(text) {
    const clean = String(text || '').replace(/```[a-z]*\n?/gi, '').replace(/\*\*/g, '');
    const blocks = clean.split(/^\s*(?:---|@@\s*DIVIDA|@@\s*QUESTAO)\s*$/im).map(b => b.trim()).filter(Boolean);
    const items = [];
    blocks.forEach(block => {
      const fields = {};
      block.split('\n').forEach(line => {
        const m = line.match(/^\s*([A-Z_À-Ú ]{3,30})\s*:\s*(.*)$/i);
        if (m) fields[m[1].trim().toUpperCase().replace(/\s+/g, '_')] = m[2].trim();
      });
      const name = fields.NOME || fields.DIVIDA || fields.DESCRICAO;
      if (!name) return;
      let cur = parseInt(fields.PARCELA_ATUAL, 10) || null;
      let total = parseInt(fields.TOTAL_PARCELAS, 10) || null;
      const parcela = fields.PARCELA || '';
      const pm = parcela.match(/(\d+)\s*\/\s*(\d+)/);
      if (pm) { cur = cur || +pm[1]; total = total || +pm[2]; }
      let type = (fields.TIPO || '').toLowerCase();
      if (fields.CARTAO && type !== 'fixa') type = 'cartao';
      if (!['parcelada', 'fixa', 'cartao', 'avulsa'].includes(type)) type = total && total > 1 ? 'parcelada' : 'avulsa';
      items.push({
        name,
        category: fields.CATEGORIA || 'Outros',
        type,
        amount: parseBRNumber(fields.VALOR_PARCELA || fields.VALOR || fields.VALOR_MENSAL),
        currentInstallment: cur || 1,
        totalInstallments: total || 1,
        dueDay: parseInt(fields.VENCIMENTO_DIA, 10) || null,
        nextDue: parseBRDate(fields.PROXIMO_VENCIMENTO || fields.VENCIMENTO),
        cardName: fields.CARTAO || null,
        closingDay: parseInt(fields.FECHAMENTO_DIA, 10) || null,
        owner: 'nossa'
      });
    });
    return items;
  }
  function isDuplicate(state, item) {
    return (state.debts || []).some(d => d.status !== 'quitada' &&
      d.name.trim().toLowerCase() === item.name.trim().toLowerCase() &&
      round2(d.amount) === round2(item.amount) &&
      (d.totalInstallments || 1) === (item.totalInstallments || 1));
  }

  return {
    cents, money, round2, parseISO, iso, todayISO, daysInMonth, addMonths, diffDays, monthKey,
    emptyState, invoiceDueDate, debtNextDue, debtDueDay, debtEndDate, debtRemainingTotal,
    occurrences, incomeOccurrences, workdaysBetween, computeMeta, monthTotals, totalDebts,
    byCategory, applyPayment, simulate, PROMPT_IA, parseBRNumber, parseBRDate, parseImport, isDuplicate
  };
});
