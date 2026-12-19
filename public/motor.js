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
  function normalizeText(v) {
    return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\\([*_`~])/g, '$1').replace(/\\+$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }
  function cleanName(v) {
    return String(v == null ? '' : v).replace(/\\([*_`~])/g, '$1').replace(/\\+$/g, '').replace(/\s+/g, ' ').trim();
  }
  const DEBT_TYPES = ['fixa', 'cartao_parcelado', 'cartao_avista', 'parcelada', 'avulsa', 'debito'];
  function isCardType(type) { return type === 'cartao' || type === 'cartao_parcelado' || type === 'cartao_avista'; }
  function isDebitType(type) { return type === 'debito'; }
  function normalizeDebtType(type, totalInstallments, cardId) {
    const total = Math.max(1, parseInt(totalInstallments, 10) || 1);
    if (DEBT_TYPES.includes(type)) return type;
    if (type === 'cartao') return total > 1 ? 'cartao_parcelado' : 'cartao_avista';
    if (cardId) return total > 1 ? 'cartao_parcelado' : 'cartao_avista';
    return 'avulsa';
  }
  function validDay(v) {
    const n = parseInt(v, 10);
    return n >= 1 && n <= 31 ? n : null;
  }
  function nextDueFromDay(day, fromISO) {
    const d = validDay(day);
    if (!d) return null;
    const from = parseISO(fromISO) || new Date();
    let candidate = dateFromDay(from.getFullYear(), from.getMonth(), d);
    if (iso(candidate) < iso(from)) candidate = addMonths(candidate, 1, d);
    return iso(candidate);
  }
  /* Estado vindo do servidor/backup nunca pode quebrar a tela:
     garante arrays, números e dias válidos; cartão sem nome válido
     (ex.: "\" criado por importação bugada) é descartado e a dívida
     é desvinculada mantendo o vencimento que ela já tinha. */
  function sanitizeState(raw) {
    const s = emptyState();
    if (!raw || typeof raw !== 'object') return s;
    const rs = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    ['ceiling', 'fuelPerDay', 'maintenancePerDay', 'reserve', 'reserveFloor'].forEach(k => {
      const n = Number(rs[k]);
      if (isFinite(n)) s.settings[k] = round2(k === 'reserve' ? n : Math.max(0, n));
    });
    if (Array.isArray(rs.workDays)) {
      const wd = [...new Set(rs.workDays.map(Number).filter(d => d >= 0 && d <= 6))].sort();
      if (wd.length) s.settings.workDays = wd;
    }
    const arr = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
    s.cards = arr(raw.cards).filter(c => cleanName(c.name) && /[a-z0-9]/i.test(cleanName(c.name))).map(c => ({
      id: String(c.id || ''), name: cleanName(c.name),
      closingDay: validDay(c.closingDay), dueDay: validDay(c.dueDay)
    })).filter(c => c.id);
    const cardIds = new Set(s.cards.map(c => c.id));
    s.debts = arr(raw.debts).filter(d => cleanName(d.name)).map(d => {
      const total = Math.max(1, parseInt(d.totalInstallments, 10) || 1);
      const cur = Math.min(total, Math.max(1, parseInt(d.currentInstallment, 10) || 1));
      return Object.assign({}, d, {
        id: String(d.id || ''), name: cleanName(d.name),
        category: cleanName(d.category) || 'Outros',
        type: normalizeDebtType(d.type, total, d.cardId && cardIds.has(String(d.cardId)) ? String(d.cardId) : null),
        amount: Math.max(0, round2(d.amount)),
        currentInstallment: cur, totalInstallments: total,
        nextDue: parseISO(d.nextDue) ? String(d.nextDue).slice(0, 10) : null,
        dueDay: validDay(d.dueDay),
        cardId: isCardType(normalizeDebtType(d.type, total, d.cardId)) && d.cardId && cardIds.has(String(d.cardId)) ? String(d.cardId) : null,
        purchaseDate: parseISO(d.purchaseDate) ? String(d.purchaseDate).slice(0, 10) : null,
        variable: !!d.variable,
        owner: d.owner === 'terceiro' ? 'terceiro' : 'nossa',
        status: d.status === 'quitada' ? 'quitada' : 'ativa',
        partialPaid: Math.max(0, round2(d.partialPaid)),
        paidMonths: Array.isArray(d.paidMonths) ? d.paidMonths.filter(x => /^\d{4}-\d{2}$/.test(x)) : [],
        realValues: d.realValues && typeof d.realValues === 'object' ? d.realValues : {}
      });
    }).filter(d => d.id);
    s.incomes = arr(raw.incomes).map(i => ({
      id: String(i.id || ''), name: cleanName(i.name) || 'Salário',
      amount: Math.max(0, round2(i.amount)), day: validDay(i.day) || 1,
      receivedMonths: Array.isArray(i.receivedMonths) ? i.receivedMonths.filter(x => /^\d{4}-\d{2}$/.test(x)) : []
    })).filter(i => i.id && i.amount > 0);
    s.payments = arr(raw.payments);
    s.earnings = arr(raw.earnings);
    s.history = arr(raw.history).filter(h => h.text).map(h => ({
      id: String(h.id || ''), date: parseISO(h.date) ? String(h.date).slice(0, 10) : todayISO(), text: String(h.text)
    }));
    return s;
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

  function debtNextDue(debt, cards, today) {
    /* Vencimento explícito (importação/manual) vence a derivação por
       compra: compra importada sem data NÃO pode empurrar a fatura
       atual para o mês seguinte usando "hoje" como data da compra. */
    if (debt.nextDue) return debt.nextDue;
    if (isCardType(debt.type) && debt.cardId && debt.purchaseDate) {
      const card = (cards || []).find(c => c.id === debt.cardId);
      if (card && card.closingDay && card.dueDay) {
        const first = invoiceDueDate(debt.purchaseDate, card.closingDay, card.dueDay);
        return iso(addMonths(first, (debt.currentInstallment || 1) - 1, card.dueDay));
      }
    }
    const day = debtDueDay(debt, cards);
    if (day) return nextDueFromDay(day, today || todayISO());
    return null;
  }
  function debtDueDay(debt, cards) {
    if (isCardType(debt.type) && debt.cardId) {
      const card = (cards || []).find(c => c.id === debt.cardId);
      if (card) return card.dueDay;
    }
    return validDay(debt.dueDay) || (debt.nextDue ? +debt.nextDue.slice(8, 10) : null);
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
    if (debt.owner === 'terceiro' || debt.status === 'quitada' || isDebitType(debt.type)) return [];
    const next = debtNextDue(debt, cards);
    if (!next) return [];
    const day = debtDueDay(debt, cards) || +next.slice(8, 10);
    const out = [];
    if (debt.type === 'fixa') {
      const n = horizonMonths || 12;
      for (let i = 0; i < n; i++) {
        const d = iso(addMonths(next, i, day));
        const mk = monthKey(d);
        if ((debt.paidMonths || []).includes(mk)) continue;
        const real = debt.realValues && debt.realValues[mk];
        let amount = real != null ? real : debt.amount;
        if (i === 0 && debt.partialPaid) amount = Math.max(0, amount - debt.partialPaid);
        out.push({ debtId: debt.id, name: debt.name, category: debt.category || 'Outros', date: d, amount: round2(amount), installment: null, estimated: real == null && !!debt.variable });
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

    let horizon = iso(addMonths(today, 3, parseISO(today).getDate()));
    (extraEvents || []).forEach(e => { if (e.date > horizon) horizon = e.date; });
    const windows = [];
    let cumDue = 0;
    const byDate = {};
    /* Tudo que já venceu é devido HOJE: várias parcelas atrasadas
       somam na mesma janela, não uma por mês passado. */
    events.filter(e => e.date <= horizon).forEach(e => {
      const key = e.date < today ? today : e.date;
      byDate[key] = round2((byDate[key] || 0) + e.amount);
    });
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
    return round2((state.debts || []).filter(d => d.owner !== 'terceiro' && d.status !== 'quitada' && d.type !== 'fixa' && !isDebitType(d.type))
      .reduce((a, d) => a + debtRemainingTotal(d), 0));
  }
  function byCategory(state) {
    const map = {};
    (state.debts || []).filter(d => d.owner !== 'terceiro' && d.status !== 'quitada' && !isDebitType(d.type)).forEach(d => {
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
    if (!debt || debt.owner === 'terceiro' || debt.status === 'quitada' || isDebitType(debt.type)) return { ok: false, error: 'Dívida não pagável.' };
    let pay = round2(amount);
    if (!(pay > 0)) return { ok: false, error: 'Valor inválido.' };
    state.payments = state.payments || [];
    state.history = state.history || [];
    let excess = 0;
    if (debt.type === 'fixa') {
      const next = debtNextDue(debt, state.cards, dateISO);
      if (!next) return { ok: false, error: 'Conta fixa sem vencimento.' };
      const mk = monthKey(next);
      debt.paidMonths = debt.paidMonths || [];
      debt.realValues = debt.realValues || {};
      const dueAmount = round2(realValue != null ? realValue : debt.amount);
      if (realValue != null) debt.realValues[mk] = dueAmount;
      debt.partialPaid = round2((debt.partialPaid || 0) + pay);
      if (debt.partialPaid >= dueAmount) {
        excess = round2(debt.partialPaid - dueAmount);
        pay = round2(pay - excess);
        debt.partialPaid = 0;
        if (!debt.paidMonths.includes(mk)) debt.paidMonths.push(mk);
        debt.nextDue = iso(addMonths(next, 1, debtDueDay(debt, state.cards) || +next.slice(8, 10)));
      }
    } else {
      const remainingTotal = debtRemainingTotal(debt);
      if (pay > remainingTotal) { excess = round2(pay - remainingTotal); pay = remainingTotal; }
      debt.partialPaid = round2((debt.partialPaid || 0) + pay);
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
        if (debt.nextDue) {
          debt.nextDue = iso(addMonths(debt.nextDue, 1, debtDueDay(debt, state.cards) || +debt.nextDue.slice(8, 10)));
        }
        /* sem nextDue explícito, cartão deriva de compra+fechamento+parcela */
      }
    }
    state.settings.reserve = round2((state.settings.reserve || 0) - pay);
    state.payments.push({ id: 'p' + Date.now() + Math.random().toString(36).slice(2, 7), debtId, date: dateISO, amount: pay });
    state.history.unshift({ id: 'h' + Date.now() + Math.random().toString(36).slice(2, 7), date: dateISO, text: 'Pagou ' + debt.name + ': R$ ' + pay.toFixed(2).replace('.', ',') + (debt.status === 'quitada' ? ' — quitada' : '') });
    return { ok: true, finished: debt.status === 'quitada', paid: pay, excess };
  }


  function daysRemaining(dateISO, today) {
    if (!parseISO(dateISO) || !parseISO(today)) return null;
    return diffDays(today, dateISO);
  }
  function daysRemainingLabel(dateISO, today) {
    const n = daysRemaining(dateISO, today);
    if (n == null) return 'sem vencimento';
    if (n < -1) return 'vencido há ' + Math.abs(n) + ' dias';
    if (n === -1) return 'vencido ontem';
    if (n === 0) return 'vence hoje';
    if (n === 1) return 'vence amanhã';
    return 'faltam ' + n + ' dias';
  }
  function currentAmount(debt, today) {
    if (debt.type === 'fixa') {
      const occ = occurrences(debt, [], 2);
      return occ.length ? occ[0].amount : round2(debt.amount || 0);
    }
    return round2(Math.max(0, (debt.amount || 0) - (debt.partialPaid || 0)));
  }
  /* Cartão agrupado pela próxima fatura: total que tem que pagar do
     cartão todo naquele vencimento. Terceiro, quitada e débito fora.
     Parcelas futuras do mesmo cartão formam o grupo do vencimento delas. */
  function cardGroups(state, today) {
    const groups = new Map();
    (state.debts || []).filter(d => d.owner !== 'terceiro' && d.status !== 'quitada' && !isDebitType(d.type) && isCardType(d.type))
      .forEach(d => {
        const due = debtNextDue(d, state.cards, today);
        const card = (state.cards || []).find(c => c.id === d.cardId) || null;
        const key = (card ? card.id : 'sem-cartao') + '|' + (due || 'sem-data');
        if (!groups.has(key)) {
          groups.set(key, {
            key, cardId: card ? card.id : null,
            name: card ? card.name : 'Cartão sem cadastro',
            closingDay: card ? card.closingDay : null,
            dueDay: card ? card.dueDay : debtDueDay(d, state.cards),
            dueDate: due, daysRemaining: daysRemaining(due, today),
            daysLabel: daysRemainingLabel(due, today),
            total: 0, itemCount: 0, items: [], overdue: !!(due && due < today)
          });
        }
        const g = groups.get(key);
        g.total = round2(g.total + currentAmount(d, today));
        g.itemCount++;
        g.items.push(d);
      });
    return Array.from(groups.values()).sort((a, b) =>
      String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31')) || a.name.localeCompare(b.name));
  }
  function fixedBills(state, today) {
    return (state.debts || []).filter(d => d.owner !== 'terceiro' && d.status !== 'quitada' && d.type === 'fixa')
      .map(d => {
        const occ = occurrences(d, state.cards, 2);
        const due = occ.length ? occ[0].date : debtNextDue(d, state.cards, today);
        return {
          debt: d, dueDate: due, daysRemaining: daysRemaining(due, today),
          daysLabel: daysRemainingLabel(due, today),
          total: occ.length ? occ[0].amount : round2(d.amount || 0),
          estimated: occ.length ? !!occ[0].estimated : !!d.variable,
          overdue: !!(due && due < today)
        };
      }).sort((a, b) => String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31')));
  }
  function setFixedRealValue(state, debtId, value, today) {
    const debt = (state.debts || []).find(d => d.id === debtId);
    const amount = round2(value);
    if (!debt || debt.type !== 'fixa' || debt.owner === 'terceiro' || !(amount >= 0)) return { ok: false };
    const due = debtNextDue(debt, state.cards, today);
    if (!due) return { ok: false };
    debt.realValues = debt.realValues || {};
    debt.realValues[monthKey(due)] = amount;
    return { ok: true, month: monthKey(due), amount };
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
    'Você vai ler prints de banco/cartão e devolver SOMENTE blocos neste formato, um por lançamento, separados por uma linha com --- .',
    'Não escreva explicação, título nem texto fora dos blocos. Não invente valor, data, parcela nem tipo que não estiver no print: deixe o campo vazio.',
    'Capture TUDO que aparecer no print, mesmo que pareça de outra pessoa.',
    'Sem markdown, sem negrito e sem barra invertida no fim das linhas.',
    'Classifique o TIPO com rigor:',
    '- fixa: somente conta recorrente mensal, como água, luz, internet ou aluguel. Compra no cartão NUNCA é fixa.',
    '- cartao_parcelado: compra no crédito com parcelas.',
    '- cartao_avista: compra no crédito sem parcela, que entra inteira na fatura daquele mês.',
    '- parcelada: parcelamento fora de cartão de crédito.',
    '- avulsa: dívida única fora de cartão e que não se repete todo mês.',
    '- debito: compra/pagamento no débito, que já saiu da conta. Não é dívida nem fatura.',
    'Se o print não deixar o tipo claro, deixe TIPO vazio. Não adivinhe.',
    'Em compra de cartão, preencha CARTAO, VENCIMENTO_DIA e FECHAMENTO_DIA sempre que aparecerem; PROXIMO_VENCIMENTO é a data da fatura atual.',
    '',
    'NOME: nome da dívida, conta ou compra',
    'CATEGORIA: Moradia, Transporte, Cartão, Alimentação, Saúde, Educação ou Outros',
    'TIPO: fixa, cartao_parcelado, cartao_avista, parcelada, avulsa ou debito',
    'VALOR_PARCELA: valor de cada parcela, da fatura ou do mês, só número, ex.: 299,90',
    'PARCELA_ATUAL: número da parcela atual, ex.: 3',
    'TOTAL_PARCELAS: total de parcelas, ex.: 10',
    'VENCIMENTO_DIA: dia do mês que vence, ex.: 15',
    'PROXIMO_VENCIMENTO: data no formato dd/mm/aaaa',
    'CARTAO: nome do cartão, se for compra no crédito',
    'FECHAMENTO_DIA: dia de fechamento do cartão, se aparecer',
    '---'
  ].join('\n');

  function parseBRNumber(v) {
    if (v == null) return null;
    let s = String(v).replace(/R\$\s*/gi, '').replace(/\\+$/g, '').trim();
    if (!s) return null;
    const m = s.match(/-?\d[\d.,]*/);
    if (!m) return null;
    s = m[0].replace(/[.,]+$/g, '');
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
    else if (/^-?\d+\.\d{3}$/.test(s)) s = s.replace('.', '');
    const n = parseFloat(s);
    return isNaN(n) ? null : round2(n);
  }
  function parseBRDate(v) {
    const s = String(v || '');
    let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return iso(dateFromDay(+m[1], +m[2] - 1, +m[3]));
    m = s.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (m) {
      let y = +m[3];
      if (y < 100) y += 2000;
      if (+m[2] >= 1 && +m[2] <= 12) return iso(dateFromDay(y, +m[2] - 1, +m[1]));
      return null;
    }
    const months = { janeiro: 0, fevereiro: 1, marco: 2, abril: 3, maio: 4, junho: 5, julho: 6, agosto: 7, setembro: 8, outubro: 9, novembro: 10, dezembro: 11 };
    m = normalizeText(s).match(/(\d{1,2}) de ([a-z]+) de (\d{4})/);
    if (m && months[m[2]] != null) return iso(dateFromDay(+m[3], months[m[2]], +m[1]));
    return null;
  }
  function parseImport(text) {
    const clean = String(text || '')
      .replace(/```[a-z]*\n?/gi, '')
      .replace(/\\([*_`~])/g, '$1')
      .replace(/\\[ \t]*$/gm, '');
    const segments = clean.split(/^\s*(?:-{3,}|\*{3,}|={3,}|@@\s*(?:DIVIDA|QUESTAO))\s*$/im)
      .map(b => b.trim()).filter(Boolean);
    const blocks = [];
    segments.forEach(segment => {
      let current = [];
      segment.split('\n').forEach(line => {
        if (/^\s*(?:[-*>•]\s*)?(?:\*\*)?NOME(?:\*\*)?\s*:/i.test(line) &&
            current.some(l => /^\s*(?:[-*>•]\s*)?(?:\*\*)?NOME(?:\*\*)?\s*:/i.test(l))) {
          blocks.push(current.join('\n'));
          current = [];
        }
        current.push(line);
      });
      if (current.join('\n').trim()) blocks.push(current.join('\n'));
    });
    const items = [];
    blocks.forEach(block => {
      const fields = {};
      block.split('\n').forEach(line => {
        const m = line.match(/^\s*(?:[-*>•]\s*)?(?:\d+[.)]\s*)?(?:\*\*)?([A-Za-zÀ-Ú_ ]{3,30}?)(?:\*\*)?\s*:\s*(.*)$/);
        if (!m) return;
        const key = normalizeText(m[1]).toUpperCase().replace(/\s+/g, '_');
        if (fields[key] == null) fields[key] = cleanName(m[2].replace(/\*\*/g, ''));
      });
      const name = cleanName(fields.NOME || fields.DIVIDA || fields.DESCRICAO || '');
      if (!name || !/[a-z0-9]/i.test(name)) return;
      let cur = parseInt(fields.PARCELA_ATUAL, 10) || null;
      let total = parseInt(fields.TOTAL_PARCELAS, 10) || null;
      const pm = String(fields.PARCELA || '').match(/(\d+)\s*(?:\/|de)\s*(\d+)/i);
      if (pm) { cur = cur || +pm[1]; total = total || +pm[2]; }
      total = Math.max(1, total || 1);
      cur = Math.min(total, Math.max(1, cur || 1));
      const rawType = normalizeText(fields.TIPO || '');
      const rawCard = cleanName(fields.CARTAO || '');
      const cardName = rawCard && /[a-z0-9]/i.test(rawCard) ? rawCard : null;
      let type = '';
      if (rawType.includes('debito') || rawType === 'debit') type = 'debito';
      else if (rawType.includes('fixa') || rawType.includes('recorrente')) type = 'fixa';
      else if (rawType.includes('avista') || rawType.includes('a vista') || rawType.includes('sem parcela')) type = 'cartao_avista';
      else if (rawType.includes('cartao') && (rawType.includes('parcel') || total > 1)) type = 'cartao_parcelado';
      else if (rawType.includes('cartao') || rawType.includes('credito')) type = total > 1 ? 'cartao_parcelado' : 'cartao_avista';
      else if (rawType.includes('parcel')) type = cardName ? 'cartao_parcelado' : 'parcelada';
      else if (rawType.includes('avulsa') || rawType.includes('unica')) type = 'avulsa';
      else if (total > 1) type = cardName ? 'cartao_parcelado' : 'parcelada';
      /* Cartão sem parcela e sem tipo no print é ambíguo: pode ser
         crédito à vista ou parcela não informada. Não inventa. */
      const needsTypeReview = !type || (type === 'fixa' && !!cardName);
      if (type === 'cartao_avista' || type === 'fixa' || type === 'debito' || type === 'avulsa') { cur = 1; total = 1; }
      let amount = parseBRNumber(fields.VALOR_PARCELA || fields.VALOR_MENSAL || fields.VALOR || fields.MENSALIDADE);
      if (amount == null && fields.VALOR_TOTAL) {
        const totalValue = parseBRNumber(fields.VALOR_TOTAL);
        if (totalValue != null) amount = round2(totalValue / total);
      }
      if (amount != null && amount < 0) amount = null;
      const categories = ['Moradia', 'Transporte', 'Cartão', 'Alimentação', 'Saúde', 'Educação', 'Outros'];
      const category = categories.find(c => normalizeText(c) === normalizeText(fields.CATEGORIA || '')) || cleanName(fields.CATEGORIA || '') || 'Outros';
      items.push({
        name,
        category,
        type,
        amount,
        currentInstallment: cur,
        totalInstallments: total,
        dueDay: validDay(fields.VENCIMENTO_DIA),
        nextDue: parseBRDate(fields.PROXIMO_VENCIMENTO || fields.VENCIMENTO),
        cardName,
        closingDay: validDay(fields.FECHAMENTO_DIA),
        owner: 'nossa',
        include: type !== 'debito' && !!type,
        needsTypeReview
      });
    });
    return items;
  }

  function preparePreviewItems(state, items) {
    const seen = [];
    return (items || []).map(item => {
      const duplicate = isDuplicate(state, item) || seen.some(x =>
        normalizeText(x.name) === normalizeText(item.name) &&
        round2(x.amount) === round2(item.amount) &&
        (x.totalInstallments || 1) === (item.totalInstallments || 1) &&
        (x.currentInstallment || 1) === (item.currentInstallment || 1) &&
        x.type === item.type);
      seen.push(item);
      return Object.assign({}, item, {
        duplicate,
        include: item.include != null ? !!item.include : item.type !== 'debito' && !!item.type
      });
    });
  }
  function previewTotals(items) {
    const list = items || [];
    const sum = pred => round2(list.filter(pred).reduce((a, i) => a + (i.amount || 0), 0));
    const payable = i => i.include && !i.duplicate && i.amount != null && i.type && !isDebitType(i.type);
    return {
      ours: sum(i => payable(i) && i.owner !== 'terceiro'),
      third: sum(i => payable(i) && i.owner === 'terceiro'),
      debit: sum(i => isDebitType(i.type)),
      skipped: list.filter(i => !payable(i)).length
    };
  }
  function isDuplicate(state, item) {
    return (state.debts || []).some(d => d.status !== 'quitada' &&
      normalizeText(d.name) === normalizeText(item.name) &&
      round2(d.amount) === round2(item.amount) &&
      (d.totalInstallments || 1) === (item.totalInstallments || 1));
  }

  return {
    cents, money, round2, parseISO, iso, todayISO, daysInMonth, addMonths, diffDays, monthKey,
    emptyState, sanitizeState, normalizeText, cleanName, validDay, nextDueFromDay, DEBT_TYPES, isCardType, isDebitType, normalizeDebtType,
    daysRemaining, daysRemainingLabel, cardGroups, fixedBills, setFixedRealValue, preparePreviewItems, previewTotals,
    invoiceDueDate, debtNextDue, debtDueDay, debtEndDate, debtRemainingTotal,
    occurrences, incomeOccurrences, workdaysBetween, computeMeta, monthTotals, totalDebts,
    byCategory, applyPayment, simulate, PROMPT_IA, parseBRNumber, parseBRDate, parseImport, isDuplicate
  };
});
