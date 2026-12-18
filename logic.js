/* Logique pure de l'app (sans DOM) : dates, planning de travail, salaire, transport, pourboires, 13e mois, avances. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 86400000;

  // Les dates sont manipulées comme des numéros de jour (entiers), pour éviter tout souci de fuseau horaire.
  const parse = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / DAY;
  };
  const fmt = (n) => {
    const t = new Date(n * DAY);
    return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0');
  };
  const weekday = (n) => new Date(n * DAY).getUTCDay(); // 0 = dimanche
  const todayNum = () => {
    const d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
  };
  const round2 = (x) => Math.round(x * 100) / 100;
  const round1 = (x) => Math.round(x * 10) / 10;

  function defaults(today) {
    return {
      v: 1,
      settings: {
        monthly: 2160,
        divisor: 30,
        rateOverride: null,
        transport: 10.6,
        restWeekday: 3, // mercredi
        altStart: '2026-12-16',
        altAnchor: null, // 'work' | 'off' | null : statut du premier jour du 12x36
        salaryBase: fmt(today), // dernier jour couvert par le dernier salaire reçu
        trackStart: fmt(today), // début du suivi du transport
        transportCredit: 0, // jours de transport déjà avancés au début du suivi
        thirteenthStart: '2026-12-01', // début du calcul du 13e mois (décembre 2026 par défaut)
        setupDone: false,
      },
      payments: [],
      overrides: {},
    };
  }

  const rate = (s) => (s.rateOverride != null && s.rateOverride > 0 ? s.rateOverride : s.monthly / s.divisor);

  // Statut prévu d'un jour : 'work' | 'off' | 'unknown'
  function planned(n, s) {
    const alt = parse(s.altStart);
    if (n >= alt) {
      if (!s.altAnchor) return 'unknown';
      const same = (((n - alt) % 2) + 2) % 2 === 0;
      const anchorWork = s.altAnchor === 'work';
      return same === anchorWork ? 'work' : 'off';
    }
    return weekday(n) === s.restWeekday ? 'off' : 'work';
  }

  function dayStatus(n, st) {
    const o = st.overrides[fmt(n)];
    return o || planned(n, st.settings);
  }

  function countWork(a, b, st) {
    let c = 0;
    for (let n = a; n <= b; n++) if (dayStatus(n, st) === 'work') c++;
    return c;
  }

  const ofType = (st, type) => st.payments.filter((p) => p.type === type);
  const sumDays = (st, type) => ofType(st, type).reduce((a, p) => a + (+p.days || 0), 0);
  const sumAmount = (list) => round2(list.reduce((a, p) => a + (+p.amount || 0), 0));
  function lastOf(st, type) {
    const list = ofType(st, type).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return list.length ? list[list.length - 1] : null;
  }

  // Avances (adiantamento) : ne touchent pas aux jours travaillés, déduites sur le mois en cours.
  function advances(st, today) {
    const ym = fmt(today).slice(0, 7);
    const list = ofType(st, 'advance');
    const monthList = list.filter((p) => p.date.slice(0, 7) === ym);
    const currentMonth = sumAmount(monthList);
    const last = lastOf(st, 'advance');
    return {
      currentMonth,
      monthCount: monthList.length,
      total: sumAmount(list),
      last,
      sinceLast: last ? today - parse(last.date) : null,
    };
  }

  function salary(st, today) {
    const s = st.settings;
    const r = rate(s);
    const through = parse(s.salaryBase) + sumDays(st, 'salary');
    const unpaid = Math.max(0, today - through);
    const due = round2(unpaid * r);
    const adv = advances(st, today);
    const advanceDaysEq = r > 0 ? round1(adv.currentMonth / r) : 0;
    const netUnpaidDays = Math.max(0, round1(unpaid - advanceDaysEq));
    const netDue = round2(Math.max(0, due - adv.currentMonth));
    const last = lastOf(st, 'salary');
    return {
      rate: r,
      through,
      unpaidDays: unpaid,
      due,
      advanceDaysEq,
      netUnpaidDays,
      netDue,
      aheadDays: Math.max(0, through - today),
      last,
      sinceLast: last ? today - parse(last.date) : null,
    };
  }

  function transport(st, today) {
    const s = st.settings;
    const paidDays = (+s.transportCredit || 0) + sumDays(st, 'transport');
    const track = parse(s.trackStart);
    const worked = today >= track ? countWork(track, today, st) : 0;
    const balance = paidDays - worked;
    let coveredUntil = null;
    let uncertain = false;
    if (balance === 0) coveredUntil = today;
    if (balance > 0) {
      let rem = balance;
      let n = today;
      let guard = 0;
      while (rem > 0 && guard < 800) {
        n++;
        guard++;
        const d = dayStatus(n, st);
        if (d === 'unknown') {
          uncertain = true;
          n = n - 1;
          break;
        }
        if (d === 'work') rem--;
      }
      coveredUntil = n;
    }
    const last = lastOf(st, 'transport');
    return {
      rate: s.transport,
      paidDays,
      worked,
      balance,
      owedDays: balance < 0 ? -balance : 0,
      owed: round2(Math.max(0, -balance) * s.transport),
      creditDays: Math.max(0, balance),
      coveredUntil,
      uncertain,
      last,
      sinceLast: last ? today - parse(last.date) : null,
    };
  }

  function tips(st, today) {
    const list = ofType(st, 'tips');
    const weekly = [];
    for (let i = 7; i >= 0; i--) {
      const end = today - i * 7;
      const start = end - 6;
      weekly.push(sumAmount(list.filter((p) => parse(p.date) >= start && parse(p.date) <= end)));
    }
    const last = lastOf(st, 'tips');
    return {
      weekly,
      avg: round2(weekly.reduce((a, b) => a + b, 0) / 8),
      last,
      sinceLast: last ? today - parse(last.date) : null,
      total: sumAmount(list),
    };
  }

  // Calcul du 13e mois à partir de settings.thirteenthStart (par défaut : 2026-12-01)
  function thirteenth(st, today) {
    const s = st.settings;
    const startStr = s.thirteenthStart || '2026-12-01';
    const startYm = startStr.slice(0, 7);
    const todayYm = fmt(today).slice(0, 7);

    const [sy, sm] = startYm.split('-').map(Number);
    const [ty, tm] = todayYm.split('-').map(Number);
    const monthShare = round2((+s.monthly || 0) / 12);

    const monthsCount = (ty - sy) * 12 + (tm - sm) + 1;
    const active = monthsCount > 0;
    const accruedTotal = active ? round2(monthsCount * monthShare) : 0;

    const list = ofType(st, 'thirteenth');
    const receivedThisMonth = sumAmount(list.filter((p) => p.date.slice(0, 7) === todayYm));
    const receivedSinceStart = sumAmount(list.filter((p) => p.date.slice(0, 7) >= startYm));

    const remainingThisMonth = active ? round2(Math.max(0, monthShare - receivedThisMonth)) : 0;
    const remainingTotal = active ? round2(Math.max(0, accruedTotal - receivedSinceStart)) : 0;
    const last = lastOf(st, 'thirteenth');

    return {
      startStr,
      startYm,
      active,
      monthShare,
      monthsCount: active ? monthsCount : 0,
      accruedTotal,
      receivedThisMonth,
      remainingThisMonth,
      receivedSinceStart,
      remainingTotal,
      last,
      sinceLast: last ? today - parse(last.date) : null,
    };
  }

  function monthTotals(st, today) {
    const ym = fmt(today).slice(0, 7);
    const by = { salary: 0, advance: 0, transport: 0, tips: 0, thirteenth: 0 };
    st.payments.forEach((p) => {
      if (p.date.slice(0, 7) === ym) by[p.type] = round2((by[p.type] || 0) + (+p.amount || 0));
    });
    return { ...by, total: round2(by.salary + by.advance + by.transport + by.tips + by.thirteenth) };
  }

  // Totaux reçus par mois sur les n derniers mois (le dernier = mois en cours).
  function monthlySeries(st, today, n) {
    const d = new Date(today * DAY);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const first = new Date(Date.UTC(y, m - i, 1));
      const ym = first.getUTCFullYear() + '-' + String(first.getUTCMonth() + 1).padStart(2, '0');
      const by = { ym, first: first.getTime() / DAY, salary: 0, advance: 0, transport: 0, tips: 0, thirteenth: 0 };
      st.payments.forEach((p) => {
        if (p.date.slice(0, 7) === ym) by[p.type] = round2((by[p.type] || 0) + (+p.amount || 0));
      });
      by.total = round2(by.salary + by.advance + by.transport + by.tips + by.thirteenth);
      out.push(by);
    }
    return out;
  }

  function allTotals(st) {
    const by = { salary: 0, advance: 0, transport: 0, tips: 0, thirteenth: 0 };
    st.payments.forEach((p) => {
      by[p.type] = round2((by[p.type] || 0) + (+p.amount || 0));
    });
    return { ...by, total: round2(by.salary + by.advance + by.transport + by.tips + by.thirteenth) };
  }

  return { DAY, parse, fmt, weekday, todayNum, round2, round1, defaults, rate, planned, dayStatus, countWork, salary, advances, transport, tips, thirteenth, monthTotals, monthlySeries, allTotals };
});
