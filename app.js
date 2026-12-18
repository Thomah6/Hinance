(function () {
  'use strict';
  const L = window.Logic;
  const KEY = 'revenus.v1';
  const CHAT_KEY = 'revenus.chat.cfg.v1';
  const DEFAULT_AI_URL = 'https://api.llmapi.ai/v1';
  const DEFAULT_AI_MODEL = 'gpt-4o-mini';

  const TYPES = {
    salary: 'Salaire',
    advance: 'Avance',
    transport: 'Transport',
    tips: 'Pourboires',
    thirteenth: '13e mois',
  };

  // ---------- Formats ----------
  const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const brl = (n) => brlFmt.format(n || 0);
  const dShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const dLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const dMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const fs = (n) => dShort.format(new Date(n * L.DAY));
  const fl = (n) => dLong.format(new Date(n * L.DAY));
  const pl = (n, one, many) => n + ' ' + (n > 1 ? many : one);
  const fmtDays = (n, one, many) => (Number.isInteger(n) ? pl(n, one, many) : `~${String(n).replace('.', ',')} ${many}`);
  const ago = (n) => (n === 0 ? "aujourd'hui" : n === 1 ? 'hier' : n > 1 ? 'il y a ' + n + ' jours' : 'dans ' + -n + ' jours');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- État ----------
  function migrate(s) {
    const d = L.defaults(L.todayNum());
    return {
      v: 1,
      settings: Object.assign({}, d.settings, s.settings || {}),
      payments: Array.isArray(s.payments) ? s.payments : [],
      overrides: s.overrides && typeof s.overrides === 'object' ? s.overrides : {},
    };
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return migrate(JSON.parse(raw));
    } catch (e) {}
    return L.defaults(L.todayNum());
  }
  let state = load();
  let view = 'home';
  let histFilter = 'all';
  const now0 = new Date();
  let cal = { y: now0.getFullYear(), m: now0.getMonth() };
  let sheetState = null;
  let chatHistory = []; // [{ role: 'user'|'assistant', content: '...' }]
  let chatOpen = false;
  let chatBusy = false;

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      toast("Impossible d'enregistrer : le stockage du navigateur est bloqué ou plein.");
    }
  }

  const $ = (s) => document.querySelector(s);
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2600);
  }

  // ---------- Accueil ----------
  function anchorBanner(t) {
    const s = state.settings;
    const alt = L.parse(s.altStart);
    if (s.altAnchor || t < alt - 7) return '';
    const d = fs(alt);
    const q = t >= alt ? `Le planning 12x36 a commencé le ${d}. Ce jour-là, tu as travaillé ou tu étais de repos ?` : `Le planning 12x36 commence le ${d}. Ce jour-là, tu travailles ou tu es de repos ?`;
    return `<div class="banner"><p>${q}</p><div class="btns"><button class="btn" data-act="anchor" data-v="work" type="button">Travail</button><button class="btn alt" data-act="anchor" data-v="off" type="button">Repos</button></div></div>`;
  }

  // ---------- Icônes (SVG en trait) ----------
  const ICONS = {
    salary: '<rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 10h.01M18 14h.01"/>',
    advance: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>',
    transport: '<rect x="4.5" y="3.5" width="15" height="14" rx="3"/><path d="M4.5 11h15M8 20.5v-3M16 20.5v-3M8 14.2h.01M16 14.2h.01"/>',
    tips: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7"/><path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
    thirteenth: '<path d="M12 3l2.6 5.3 5.9.8-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.8z"/>',
    chat: '<path d="M20 14a3 3 0 0 1-3 3H8l-4 4V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3z"/>',
    send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.salary}</svg>`;

  const dMonthShort = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
  const dMonthName = new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' });
  const WD = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  let selBar = -1;
  let intro = true;

  function dots(n, cls, max) {
    const cap = max || 15;
    const count = Math.ceil(n || 0);
    if (!(count > 0)) return '';
    let h = '';
    for (let i = 0; i < Math.min(count, cap); i++) h += `<i class="${cls}"></i>`;
    if (count > cap) h += `<b class="more">+${count - cap}</b>`;
    return `<div class="dots" aria-hidden="true">${h}</div>`;
  }

  function weekStrip(t) {
    let h = '';
    for (let i = 0; i < 7; i++) {
      const n = t + i;
      const st = L.dayStatus(n, state);
      const lbl = st === 'work' ? 'Travail' : st === 'off' ? 'Repos' : 'À voir';
      h += `<button class="pill ${st}${i === 0 ? ' today' : ''}" data-act="day" data-d="${L.fmt(n)}" type="button" aria-label="${esc(fl(n))} : ${lbl}"><span class="wd">${WD[L.weekday(n)]}</span><span class="dn">${new Date(n * L.DAY).getUTCDate()}</span><span class="st">${lbl}</span></button>`;
    }
    return h;
  }

  function monthChart(series, sel) {
    const max = Math.max.apply(null, series.map((s) => s.total).concat([1]));
    const H = 124;
    const hh = (v) => (v > 0 ? Math.max(4, Math.round((v / max) * H)) : 0);
    const cols = series
      .map((s, i) => {
        const label = dMonthShort.format(new Date(s.first * L.DAY)).replace('.', '');
        const segs = ['tips', 'thirteenth', 'transport', 'advance', 'salary'].map((k) => (s[k] > 0 ? `<i class="sg ${k}" style="height:${hh(s[k])}px"></i>` : '')).join('');
        return `<button class="col${i === sel ? ' on' : ''}" data-act="bar" data-i="${i}" type="button" aria-pressed="${i === sel}" aria-label="${esc(dMonthName.format(new Date(s.first * L.DAY)))} : ${esc(brl(s.total))}"><span class="stack">${segs || '<i class="sg none"></i>'}</span><span class="lb">${esc(label)}</span></button>`;
      })
      .join('');
    const s = series[sel];
    const name = dMonthName.format(new Date(s.first * L.DAY));
    const line = (k, label) => `<div class="lg"><i class="sw ${k}"></i><span>${label}</span><b>${brl(s[k])}</b></div>`;
    return `<div class="chart${intro ? ' intro' : ''}">${cols}</div>
      <div class="chart-cap"><p class="cap-t"><span style="text-transform:capitalize">${esc(name)}</span><b>${brl(s.total)}</b></p>${line('salary', 'Salaire')}${line('advance', 'Avances')}${line('transport', 'Transport')}${line('tips', 'Pourboires')}${line('thirteenth', '13e mois')}</div>`;
  }

  function homeView() {
    const t = L.todayNum();
    const sal = L.salary(state, t);
    const adv = L.advances(state, t);
    const tr = L.transport(state, t);
    const tp = L.tips(state, t);
    const th = L.thirteenth(state, t);
    const series = L.monthlySeries(state, t, 6);
    const sel = selBar < 0 || selBar > 5 ? 5 : selBar;
    const all = L.allTotals(state);

    const hasAdv = adv.currentMonth > 0;
    const salNetDue = sal.netDue;
    const advExcess = L.round2(Math.max(0, adv.currentMonth - sal.due));
    const due = L.round2(salNetDue + tr.owed);

    const salNote = hasAdv ? `${fmtDays(sal.netUnpaidDays, 'jour impayé', 'jours impayés')} (quasi)` : pl(sal.unpaidDays, 'jour impayé', 'jours impayés');
    let salMeta = `Payé jusqu'au ${fs(sal.through)}, à ${brl(sal.rate)} par jour`;
    if (sal.aheadDays > 0) salMeta = `Payé d'avance de ${pl(sal.aheadDays, 'jour', 'jours')}, jusqu'au ${fs(sal.through)}`;
    const salLast = sal.last ? `Dernier paiement ${ago(sal.sinceLast)} : ${brl(sal.last.amount)}` : "Aucun salaire enregistré pour l'instant";
    const salAdvNote = hasAdv
      ? `<p class="meta warn">Avances ce mois-ci : − ${brl(adv.currentMonth)} (~${String(sal.advanceDaysEq).replace('.', ',')} j) · Brut : ${pl(sal.unpaidDays, 'jour', 'jours')} (${brl(sal.due)})</p>${advExcess > 0 ? `<p class="meta">Avance supérieure aux jours accumulés de ${brl(advExcess)}.</p>` : ''}`
      : '';

    let trFig, trNote, trDots = '', trMeta = '', warn = '';
    if (tr.owedDays > 0) {
      trFig = brl(tr.owed);
      trNote = pl(tr.owedDays, 'jour dû', 'jours dus');
      trDots = dots(tr.owedDays, 'owed');
    } else {
      trFig = pl(tr.creditDays, 'jour', 'jours');
      trNote = tr.creditDays > 0 ? "d'avance" : 'à jour';
      trDots = dots(tr.creditDays, 'ok');
      if (tr.coveredUntil != null) trMeta = `${tr.uncertain ? 'Couvert au moins' : 'Couvert'} jusqu'au ${fs(tr.coveredUntil)}`;
      if (tr.uncertain) warn = `<p class="meta warn">Le planning 12x36 n'est pas encore confirmé : l'estimation peut changer.</p>`;
    }
    const trLast = tr.last ? `Dernier paiement ${ago(tr.sinceLast)} : ${brl(tr.last.amount)}` : "Aucun transport enregistré pour l'instant";

    const max = Math.max.apply(null, tp.weekly.concat([1]));
    const bars = tp.weekly.map((v) => `<div class="bar${v === 0 ? ' zero' : ''}" style="height:${v === 0 ? 6 : Math.max(10, (v / max) * 100)}%" title="${esc(brl(v))}"></div>`).join('');
    const tpLast = tp.last ? `Dernier partage ${ago(tp.sinceLast)} : ${brl(tp.last.amount)}` : "Aucun pourboire enregistré pour l'instant";

    const thPct = th.monthShare > 0 ? Math.min(100, Math.round((th.receivedThisMonth / th.monthShare) * 100)) : 0;
    const thStartLabel = dMonth.format(new Date(L.parse(th.startYm + '-01') * L.DAY));
    const thLast = th.last ? `Dernier versement ${ago(th.sinceLast)} : ${brl(th.last.amount)}` : "Aucun 13e mois enregistré pour l'instant";
    const thBody = th.active
      ? `<p class="s-fig">${brl(th.remainingThisMonth)}</p>
         <div class="pbar" aria-label="Progression du 13e mois ce mois-ci"><i style="width:${thPct}%"></i></div>
         <div class="stats-grid">
           <div class="stat"><span>Part ce mois-ci</span><b>${brl(th.monthShare)}</b></div>
           <div class="stat"><span>Reçu ce mois-ci</span><b>${brl(th.receivedThisMonth)}</b></div>
           <div class="stat"><span>Acquis (${pl(th.monthsCount, 'mois', 'mois')})</span><b>${brl(th.accruedTotal)}</b></div>
           <div class="stat"><span>Reste cumulé</span><b>${brl(th.remainingTotal)}</b></div>
         </div>
         <p class="meta">Compté depuis ${esc(thStartLabel)} · Total reçu : ${brl(th.receivedSinceStart)}</p>
         <p class="meta">${esc(thLast)}</p>`
      : `<p class="s-fig">—</p><p class="meta">Le calcul du 13e mois commence en ${esc(thStartLabel)}.</p>`;

    const dl = fl(t);
    const salShare = due > 0 ? salNetDue : 0;
    const trShare = due > 0 ? tr.owed : 0;
    const split = due > 0 ? `<div class="splitbar" aria-hidden="true"><i class="s" style="flex:${salShare || 0.0001}"></i><i class="t" style="flex:${trShare || 0.0001}"></i></div>` : '';
    const heroLine = due > 0
      ? `<div class="split"><span><i class="sw salary"></i>Salaire net <b>${brl(salNetDue)}</b></span><span><i class="sw transport"></i>Transport <b>${brl(tr.owed)}</b></span></div>${hasAdv ? `<p class="split ok">Brut jours ${brl(sal.due)} − Avances ce mois ${brl(adv.currentMonth)}</p>` : ''}`
      : `<p class="split ok">${hasAdv ? `Tout est couvert (avances ce mois : ${brl(adv.currentMonth)}).` : "Tout est payé jusqu'à aujourd'hui."}</p>`;

    const recent = state.payments.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1)).slice(0, 3);
    const rows = recent.length
      ? recent.map((p) => {
          let sub;
          if (p.type === 'tips') sub = 'Part de la semaine';
          else if (p.type === 'thirteenth') sub = 'Prime annuelle';
          else if (p.type === 'advance') sub = 'Avance sur salaire';
          else sub = pl(p.days, p.type === 'salary' ? 'jour payé' : 'jour de transport', p.type === 'salary' ? 'jours payés' : 'jours de transport');
          return `<button class="row ${p.type}" data-act="edit" data-id="${esc(p.id)}" type="button"><span class="ico">${icon(p.type)}</span><span class="rt"><b>${TYPES[p.type] || p.type}</b><small>${esc(fs(L.parse(p.date)))}, ${sub}</small></span><span class="amt">${brl(p.amount)}</span></button>`;
        }).join('')
      : `<div class="empty"><p><b>Aucun paiement pour l'instant</b></p><p>Appuie sur « + » pour enregistrer ton premier paiement.</p></div>`;

    return `
      <header class="hero">
        <p class="dateline">${esc(dl.charAt(0).toUpperCase() + dl.slice(1))}</p>
        <p class="lead">Le patron te doit (net)</p>
        <p class="big">${brl(due)}</p>
        ${split}${heroLine}
      </header>
      ${anchorBanner(t)}
      <section class="card" aria-label="Les 7 prochains jours">
        <h2>7 prochains jours</h2>
        <div class="strip">${weekStrip(t)}</div>
      </section>
      <section class="stream salary">
        <div class="s-head"><span class="ico">${icon('salary')}</span><h2>Salaire</h2><span class="s-note">${esc(salNote)}</span></div>
        <p class="s-fig">${brl(salNetDue)}</p>
        ${dots(sal.netUnpaidDays, 'owed')}
        ${salAdvNote}
        <p class="meta">${esc(salMeta)}</p><p class="meta">${esc(salLast)}</p>
      </section>
      ${adv.currentMonth > 0 || adv.last ? `
      <section class="stream advance">
        <div class="s-head"><span class="ico">${icon('advance')}</span><h2>Avances</h2><span class="s-note">ce mois-ci</span></div>
        <p class="s-fig">${brl(adv.currentMonth)}</p>
        <p class="meta">Équivalent ~${String(sal.advanceDaysEq).replace('.', ',')} jours déduits du salaire net.</p>
        <p class="meta">${adv.last ? `Dernière avance ${ago(adv.sinceLast)} : ${brl(adv.last.amount)}` : ''}${adv.total > 0 ? ` · Total cumulé : ${brl(adv.total)}` : ''}</p>
      </section>` : ''}
      <section class="stream transport">
        <div class="s-head"><span class="ico">${icon('transport')}</span><h2>Transport</h2><span class="s-note">${esc(trNote)}</span></div>
        <p class="s-fig">${esc(trFig)}</p>
        ${trDots}
        <p class="meta">${brl(tr.rate)} par jour travaillé, ${pl(tr.worked, 'jour travaillé', 'jours travaillés')} depuis le ${fs(L.parse(state.settings.trackStart))}</p>
        ${trMeta ? `<p class="meta">${esc(trMeta)}</p>` : ''}${warn}<p class="meta">${esc(trLast)}</p>
      </section>
      <section class="stream thirteenth">
        <div class="s-head"><span class="ico">${icon('thirteenth')}</span><h2>13e mois</h2><span class="s-note">${th.active ? 'reste ce mois-ci' : 'pas encore actif'}</span></div>
        ${thBody}
      </section>
      <section class="stream tips">
        <div class="s-head"><span class="ico">${icon('tips')}</span><h2>Pourboires</h2><span class="s-note">moyenne par semaine</span></div>
        <p class="s-fig">${brl(tp.avg)}</p>
        <div class="bars" aria-hidden="true">${bars}</div>
        <p class="meta">8 dernières semaines, la plus récente à droite</p><p class="meta${tp.last && tp.sinceLast >= 8 ? ' warn' : ''}">${esc(tpLast)}</p>
      </section>
      <section class="card">
        <h2>Revenus des 6 derniers mois</h2>
        ${monthChart(series, sel)}
        <p class="meta">Total reçu depuis le début du suivi : ${brl(all.total)}</p>
      </section>
      <section class="card">
        <div class="card-head"><h2>Derniers paiements</h2><button class="link" data-act="tab" data-v="hist" type="button">Tout voir</button></div>
        <div class="rows">${rows}</div>
      </section>`;
  }

  // ---------- Historique ----------
  function histView() {
    let list = state.payments.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
    if (histFilter !== 'all') list = list.filter((p) => p.type === histFilter);
    const chips = [['all', 'Tout'], ['salary', 'Salaire'], ['advance', 'Avances'], ['transport', 'Transport'], ['tips', 'Pourboires'], ['thirteenth', '13e mois']]
      .map(([k, label]) => `<button class="chip" data-act="filter" data-v="${k}" aria-pressed="${histFilter === k}" type="button">${label}</button>`)
      .join('');
    let body = '';
    if (!list.length) {
      body = `<div class="empty"><p><b>Aucun paiement ici</b></p><p>Quand le patron te paie, appuie sur « Ajouter un paiement ».</p></div>`;
    } else {
      let cur = '';
      list.forEach((p) => {
        const ym = p.date.slice(0, 7);
        if (ym !== cur) {
          cur = ym;
          body += `<h3 class="month-title">${esc(dMonth.format(new Date(L.parse(ym + '-01') * L.DAY)))}</h3>`;
        }
        let t2 = '';
        if (p.type === 'salary') t2 = pl(p.days, 'jour payé', 'jours payés');
        else if (p.type === 'transport') t2 = pl(p.days, 'jour de transport', 'jours de transport');
        else if (p.type === 'advance') t2 = 'Avance sur salaire';
        else if (p.type === 'thirteenth') t2 = 'Prime 13e mois';
        else t2 = 'Part de la semaine';
        if (p.note) t2 += ', ' + esc(p.note);
        body += `<button class="item ${p.type}" data-act="edit" data-id="${esc(p.id)}" type="button"><span class="ico">${icon(p.type)}</span><span><span class="t1">${TYPES[p.type] || p.type}, ${esc(fs(L.parse(p.date)))}</span><br><span class="t2">${t2}</span></span><span class="amt">${brl(p.amount)}</span></button>`;
      });
    }
    return `<div class="page"><h1>Historique</h1><p class="lede">Touche un paiement pour le modifier ou le supprimer.</p><div class="chips">${chips}</div>${body}</div>`;
  }

  // ---------- Calendrier ----------
  function calView() {
    const first = Date.UTC(cal.y, cal.m, 1) / L.DAY;
    const nDays = new Date(Date.UTC(cal.y, cal.m + 1, 0)).getUTCDate();
    const offset = (L.weekday(first) + 6) % 7;
    const t = L.todayNum();
    const pays = {};
    state.payments.forEach((p) => {
      (pays[p.date] = pays[p.date] || {})[p.type] = 1;
    });
    const dows = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((d) => `<div class="dow">${d}</div>`).join('');
    let cells = '';
    for (let i = 0; i < offset; i++) cells += '<span class="day blank"></span>';
    let w = 0, o = 0, u = 0;
    for (let d = 1; d <= nDays; d++) {
      const n = first + d - 1;
      const ds = L.fmt(n);
      const st = L.dayStatus(n, state);
      if (st === 'work') w++;
      else if (st === 'off') o++;
      else u++;
      const dots = pays[ds] ? '<span class="pay">' + Object.keys(pays[ds]).map((k) => `<i class="${k}"></i>`).join('') + '</span>' : '';
      const label = st === 'work' ? 'travail' : st === 'off' ? 'repos' : 'pas encore connu';
      cells += `<button class="day ${st}${n === t ? ' today' : ''}${state.overrides[ds] ? ' edited' : ''}" data-act="day" data-d="${ds}" aria-label="${esc(fl(n))} : ${label}" type="button">${d}${dots}</button>`;
    }
    const title = dMonth.format(new Date(first * L.DAY));
    return `<div class="page"><h1>Calendrier</h1><p class="lede">Touche un jour pour dire si tu as travaillé ou non.</p>
      <div class="cal-head"><button data-act="prev" aria-label="Mois précédent" type="button">‹</button><h2>${esc(title)}</h2><button data-act="next" aria-label="Mois suivant" type="button">›</button></div>
      <div class="grid">${dows}${cells}</div>
      <div class="legend"><span><i class="w"></i>Travail</span><span><i class="o"></i>Repos</span><span><i class="u"></i>Pas encore connu</span></div>
      <p class="cal-sum">Ce mois-ci : ${pl(w, 'jour travaillé', 'jours travaillés')}, ${pl(o, 'jour de repos', 'jours de repos')}${u ? ', ' + pl(u, 'jour inconnu', 'jours inconnus') : ''}.</p></div>`;
  }

  // ---------- Config IA ----------
  function loadAiCfg() {
    try {
      const cfg = JSON.parse(localStorage.getItem(CHAT_KEY) || '{}');
      return {
        baseUrl: cfg.baseUrl || DEFAULT_AI_URL,
        model: cfg.model || DEFAULT_AI_MODEL,
        apiKey: cfg.apiKey || '',
      };
    } catch (e) {
      return { baseUrl: DEFAULT_AI_URL, model: DEFAULT_AI_MODEL, apiKey: '' };
    }
  }
  function saveAiCfg(cfg) {
    localStorage.setItem(CHAT_KEY, JSON.stringify(cfg));
  }

  // ---------- Réglages ----------
  function setField(label, key, type, hint, extra) {
    const v = state.settings[key];
    return `<div class="field"><label for="s-${key}">${label}</label><input id="s-${key}" data-set="${key}" type="${type}" ${type === 'number' ? 'step="any" inputmode="decimal"' : ''} value="${v == null ? '' : esc(v)}" ${extra || ''}>${hint ? `<p class="hint">${hint}</p>` : ''}</div>`;
  }
  function setView() {
    const s = state.settings;
    const ai = loadAiCfg();
    const computed = L.round2(s.monthly / s.divisor);
    const weekdays = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
    const sel = (key, opts) => `<select id="s-${key}" data-set="${key}">${opts.map(([v, l]) => `<option value="${v}" ${String(s[key] == null ? '' : s[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    return `<div class="page"><h1>Réglages</h1><p class="lede">Tout est enregistré sur ce téléphone.</p>
      <section class="group"><h2>Début</h2>
        <div class="field"><label for="s-startDate">Premier jour de travail</label><input id="s-startDate" data-set="startDate" type="date" value="${esc(s.trackStart)}"><p class="hint">Le salaire et le transport sont comptés à partir de cette date. Tes paiements déjà saisis restent en place.</p></div>
      </section>
      <section class="group"><h2>Salaire</h2>
        ${setField('Salaire mensuel (R$)', 'monthly', 'number')}
        ${setField('Diviseur (jours du mois)', 'divisor', 'number', 'Le patron divise le salaire mensuel par ce nombre.')}
        <div class="field"><label for="s-rateOverride">Salaire par jour (R$)</label><input id="s-rateOverride" data-set="rateOverride" type="number" step="any" inputmode="decimal" value="${s.rateOverride == null ? '' : esc(s.rateOverride)}" placeholder="${computed}"><p class="hint">Laisse vide pour utiliser ${brl(computed)} (mensuel ÷ ${s.divisor}). Remplis-le si le patron utilise un autre montant.</p></div>
      </section>
      <section class="group"><h2>13e mois</h2>
        ${setField('Début du calcul du 13e mois', 'thirteenthStart', 'date', `Par défaut : 1er décembre 2026. Chaque mois vaut ${brl(L.round2(s.monthly / 12))} (mensuel ÷ 12).`)}
      </section>
      <section class="group"><h2>Transport</h2>
        ${setField('Transport par jour travaillé (R$)', 'transport', 'number')}
        ${setField('Jours de transport déjà avancés au premier jour', 'transportCredit', 'number', 'À laisser à 0 si tu saisis tous tes paiements passés.')}
      </section>
      <section class="group"><h2>Planning</h2>
        <div class="field"><label for="s-restWeekday">Jour de repos actuel</label>${sel('restWeekday', weekdays.map((d, i) => [i, d]))}</div>
        ${setField('Début du planning 12x36', 'altStart', 'date', 'Un jour travaillé, un jour de repos.')}
        <div class="field"><label for="s-altAnchor">Ce premier jour du 12x36</label>${sel('altAnchor', [['', 'Pas encore connu'], ['work', 'Travail'], ['off', 'Repos']])}<p class="hint">Les jours suivants alternent automatiquement.</p></div>
      </section>
      <section class="group"><h2>Assistant IA</h2>
        <div class="field"><label for="ai-baseUrl">URL de l'API</label><input id="ai-baseUrl" data-ai="baseUrl" type="url" value="${esc(ai.baseUrl)}"></div>
        <div class="field"><label for="ai-model">Modèle</label><input id="ai-model" data-ai="model" type="text" value="${esc(ai.model)}"></div>
        <div class="field"><label for="ai-apiKey">Clé API</label><input id="ai-apiKey" data-ai="apiKey" type="password" value="${esc(ai.apiKey)}" placeholder="llmapi_..."><p class="hint">Stockée uniquement dans ce navigateur.</p></div>
      </section>
      <section class="group"><h2>Sauvegarde</h2>
        <div class="row-btns">
          <button class="btn alt" data-act="export" type="button">Exporter mes données</button>
          <button class="btn alt" data-act="import" type="button">Importer une sauvegarde</button>
          <input id="importFile" type="file" accept="application/json" hidden>
          <button class="btn danger" data-act="reset" type="button">Tout effacer</button>
        </div>
      </section></div>`;
  }

  // ---------- Chat IA (plein écran / modal dédié) ----------
  function buildAppContext() {
    const t = L.todayNum();
    const sal = L.salary(state, t);
    const adv = L.advances(state, t);
    const tr = L.transport(state, t);
    const tp = L.tips(state, t);
    const th = L.thirteenth(state, t);
    const month = L.monthTotals(state, t);
    const recentPayments = state.payments
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, 25);

    return {
      today: L.fmt(t),
      currency: 'BRL',
      settings: state.settings,
      computed: {
        salary: {
          rate: sal.rate,
          through: L.fmt(sal.through),
          unpaidDays: sal.unpaidDays,
          dueGross: sal.due,
          advanceDaysEq: sal.advanceDaysEq,
          netUnpaidDays: sal.netUnpaidDays,
          netDue: sal.netDue,
          aheadDays: sal.aheadDays,
        },
        advances: { currentMonth: adv.currentMonth, monthCount: adv.monthCount, total: adv.total },
        transport: {
          rate: tr.rate,
          paidDays: tr.paidDays,
          worked: tr.worked,
          balance: tr.balance,
          owedDays: tr.owedDays,
          owed: tr.owed,
          creditDays: tr.creditDays,
          coveredUntil: tr.coveredUntil ? L.fmt(tr.coveredUntil) : null,
          uncertain: tr.uncertain,
        },
        tips: { avgWeekly8w: tp.avg, total: tp.total, weekly: tp.weekly },
        thirteenth: th,
        currentMonthTotals: month,
      },
      recentPayments,
      overridesCount: Object.keys(state.overrides || {}).length,
    };
  }

  async function askAppAssistant(userText) {
    const cfg = loadAiCfg();
    if (!cfg.apiKey) throw new Error('Ajoute ta clé API dans Réglages → Assistant IA.');

    const endpoint = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const systemPrompt = [
      "Tu es l'assistant intégré de l'application de suivi de revenus de l'utilisateur (en BRL / R$).",
      'Réponds en français, de façon claire, directe et concise.',
      'Base-toi UNIQUEMENT sur le JSON CONTEXTE ci-dessous pour répondre sur son état, ses jours impayés, quasi-jours, avances, transport, pourboires, 13e mois et paiements.',
      "Si une info manque dans le contexte, dis-le clairement au lieu d'inventer.",
      'CONTEXTE_APP_JSON: ' + JSON.stringify(buildAppContext()),
    ].join('\n');

    chatHistory.push({ role: 'user', content: userText });
    const messages = [{ role: 'system', content: systemPrompt }, ...chatHistory.slice(-10)];

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + cfg.apiKey,
      },
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0.2 }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`API ${res.status} : ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content?.trim() || 'Réponse vide.';
    chatHistory.push({ role: 'assistant', content: reply });
    return reply;
  }

  function ensureChatUI() {
    if (!$('#chatFab')) {
      const fab = document.createElement('button');
      fab.id = 'chatFab';
      fab.className = 'chat-fab';
      fab.type = 'button';
      fab.dataset.act = 'openChat';
      fab.setAttribute('aria-label', 'Ouvrir le chat assistant');
      fab.innerHTML = `${icon('chat')}<span>Chat</span>`;
      document.body.appendChild(fab);
    }
    if (!$('#chatModal')) {
      const modal = document.createElement('section');
      modal.id = 'chatModal';
      modal.className = 'chat-modal';
      modal.hidden = true;
      modal.setAttribute('aria-label', 'Chat assistant');
      modal.innerHTML = `
        <header class="chat-top">
          <div>
            <h2>Assistant</h2>
            <p id="chatSub">Maîtrise tes données en direct</p>
          </div>
          <div class="chat-top-actions">
            <button class="chat-icon-btn" type="button" data-act="clearChat" aria-label="Effacer la conversation">Effacer</button>
            <button class="chat-icon-btn" type="button" data-act="closeChat" aria-label="Fermer le chat">${icon('close')}</button>
          </div>
        </header>
        <div class="chat-prompts" id="chatPrompts">
          <button class="chip" type="button" data-act="prompt" data-q="Combien le patron me doit net et pourquoi ?">Reste net</button>
          <button class="chip" type="button" data-act="prompt" data-q="Explique mes jours impayés et mes quasi-jours avec l'avance.">Quasi-jours</button>
          <button class="chip" type="button" data-act="prompt" data-q="Où en est mon transport et mon 13e mois ?">Transport & 13e</button>
        </div>
        <div class="chat-stream" id="chatStream"></div>
        <form class="chat-bar" id="chatComposer">
          <input id="chatField" type="text" placeholder="Pose une question sur ton état..." autocomplete="off">
          <button class="chat-send" type="submit" aria-label="Envoyer">${icon('send')}</button>
        </form>
      `;
      document.body.appendChild(modal);
    }
  }

  function renderChatStream() {
    const stream = $('#chatStream');
    const sub = $('#chatSub');
    if (!stream) return;
    const cfg = loadAiCfg();
    if (sub) sub.textContent = cfg.apiKey ? `${cfg.model} · données synchronisées` : 'Clé API à régler dans Réglages';

    if (!chatHistory.length && !chatBusy) {
      stream.innerHTML = `<div class="chat-empty"><b>Pose une question sur ton suivi</b><p>Je lis ton salaire net, tes avances, ton transport, tes pourboires, ton 13e mois et tes derniers paiements.</p></div>`;
      return;
    }

    const items = chatHistory.map((m) => `<div class="bubble ${m.role}"><p>${esc(m.content)}</p></div>`);
    if (chatBusy) items.push(`<div class="bubble assistant typing"><p>Analyse de ton état…</p></div>`);
    stream.innerHTML = items.join('');
    stream.scrollTop = stream.scrollHeight;
  }

  function openChat() {
    ensureChatUI();
    chatOpen = true;
    $('#chatModal').hidden = false;
    document.body.style.overflow = 'hidden';
    renderChatStream();
    setTimeout(() => $('#chatField')?.focus(), 40);
  }

  function closeChat() {
    chatOpen = false;
    if ($('#chatModal')) $('#chatModal').hidden = true;
    if ($('#sheet')?.hidden) document.body.style.overflow = '';
  }

  async function sendChatQuestion(q) {
    const text = (q || '').trim();
    if (!text || chatBusy) return;
    chatBusy = true;
    renderChatStream();
    try {
      await askAppAssistant(text);
    } catch (err) {
      chatHistory.push({ role: 'assistant', content: 'Erreur : ' + (err?.message || err) });
    } finally {
      chatBusy = false;
      renderChatStream();
    }
  }

  // ---------- Rendu ----------
  function render() {
    const views = { home: homeView, hist: histView, cal: calView, set: setView };
    $('#app').innerHTML = views[view]();
    if (view === 'home') intro = false;
    ensureChatUI();
    document.querySelectorAll('.tabs button').forEach((b) => (b.dataset.v === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  }

  // ---------- Feuilles ----------
  function openSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#sheet').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    $('#sheet').hidden = true;
    $('#sheetBody').innerHTML = '';
    if (!chatOpen) document.body.style.overflow = '';
    sheetState = null;
  }
  const rateFor = (type) => (type === 'salary' ? L.rate(state.settings) : type === 'transport' ? state.settings.transport : 0);

  function paymentSheet(p) {
    const cur = p || { type: 'salary', date: L.fmt(L.todayNum()), days: '', amount: '', note: '' };
    sheetState = { id: p ? p.id : null, type: cur.type, touched: !!p };
    const seg = Object.keys(TYPES).map((k) => `<button type="button" data-act="ptype" data-v="${k}" aria-pressed="${k === cur.type}">${TYPES[k]}</button>`).join('');
    openSheet(`<form id="payForm" novalidate>
      <h2>${p ? 'Modifier le paiement' : 'Nouveau paiement'}</h2>
      <p class="lede">Choisis ce que le patron t'a donné.</p>
      <div class="seg">${seg}</div>
      <div class="field"><label for="pDate">Date de réception</label><input id="pDate" type="date" value="${esc(cur.date)}" required></div>
      <div class="field" id="fDays"><label for="pDays">Nombre de jours payés</label><input id="pDays" type="number" inputmode="numeric" min="1" step="1" value="${cur.days === '' || cur.days == null ? '' : esc(cur.days)}"><p class="hint" id="pHint"></p></div>
      <div class="field"><label for="pAmount">Montant reçu (R$)</label><input id="pAmount" type="number" inputmode="decimal" step="any" min="0" value="${cur.amount === '' ? '' : esc(cur.amount)}" required></div>
      <div class="field"><label for="pNote">Note (facultatif)</label><input id="pNote" type="text" maxlength="80" value="${esc(cur.note || '')}"></div>
      <p class="error" id="pErr" hidden></p>
      <div class="btns">
        <button class="btn" type="submit">Enregistrer</button>
        ${p ? '<button class="btn danger" type="button" data-act="delPay">Supprimer ce paiement</button>' : ''}
        <button class="btn quiet" type="button" data-act="closeSheet">Annuler</button>
      </div></form>`);
    syncPaymentType();
  }
  function syncPaymentType() {
    const type = sheetState.type;
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === type)));
    const needsDays = type === 'salary' || type === 'transport';
    $('#fDays').hidden = !needsDays;
    $('#pHint').textContent = needsDays ? brl(rateFor(type)) + ' par jour. Le montant se calcule tout seul, tu peux le corriger.' : '';
    $('#pDays').labels[0].textContent = type === 'salary' ? 'Nombre de jours de salaire payés' : 'Nombre de jours de transport payés';
  }
  function showErr(msg) {
    const e = $('#pErr');
    e.textContent = msg;
    e.hidden = !msg;
  }
  function submitPayment() {
    const type = sheetState.type;
    const date = $('#pDate').value;
    const amount = parseFloat($('#pAmount').value);
    const days = parseInt($('#pDays').value, 10);
    const note = $('#pNote').value.trim();
    const needsDays = type === 'salary' || type === 'transport';
    if (!date) return showErr('Indique la date de réception.');
    if (needsDays && !(days >= 1)) return showErr('Indique le nombre de jours payés (1 ou plus).');
    if (!(amount > 0)) return showErr('Indique le montant reçu.');
    const p = { id: sheetState.id || uid(), type, date, amount: L.round2(amount), note };
    if (needsDays) p.days = days;
    const i = state.payments.findIndex((x) => x.id === p.id);
    if (i >= 0) state.payments[i] = p;
    else state.payments.push(p);
    save();
    closeSheet();
    render();
    toast('Paiement enregistré');
  }

  function daySheet(ds) {
    const n = L.parse(ds);
    const s = state.settings;
    const names = { work: 'Travail', off: 'Repos', unknown: 'Pas encore connu' };
    const isAnchor = ds === s.altStart;
    const lede = isAnchor ? 'Premier jour du planning 12x36 : ton choix décide du rythme des jours suivants.' : `Selon le planning : ${names[L.planned(n, s)].toLowerCase()}.`;
    openSheet(`<h2>${esc(fl(n))}</h2><p class="lede">${lede}</p>
      <div class="choice">
        <button class="btn" data-act="daySet" data-v="work" data-d="${ds}" type="button">J'ai travaillé</button>
        <button class="btn alt" data-act="daySet" data-v="off" data-d="${ds}" type="button">Repos</button>
        <button class="btn quiet" data-act="daySet" data-v="auto" data-d="${ds}" type="button">Revenir au planning</button>
        <button class="btn quiet" data-act="closeSheet" type="button">Fermer</button>
      </div>`);
  }
  function setDay(ds, v) {
    const s = state.settings;
    if (ds === s.altStart) {
      s.altAnchor = v === 'auto' ? null : v;
      delete state.overrides[ds];
    } else if (v === 'auto' || v === L.planned(L.parse(ds), s)) {
      delete state.overrides[ds];
    } else {
      state.overrides[ds] = v;
    }
    save();
    closeSheet();
    render();
  }

  function setupSheet() {
    const s = state.settings;
    openSheet(`<form id="setupForm" novalidate>
      <h2>Bienvenue</h2>
      <p class="lede">Deux questions pour partir sur de bonnes bases. Tu pourras tout changer dans Réglages.</p>
      <div class="field"><label for="uStart">Quel est ton premier jour de travail ?</label><input id="uStart" type="date" value="2026-11-21"><p class="hint">Si tu n'es pas sûr, mets une date proche : tu pourras la corriger dans Réglages. Ensuite, ajoute chaque paiement déjà reçu avec sa vraie date.</p></div>
      <div class="field"><label for="uRate">Salaire par jour (R$)</label><input id="uRate" type="number" step="any" inputmode="decimal" value="${L.round2(L.rate(s))}"><p class="hint">Calculé : ${brl(s.monthly)} divisé par ${s.divisor}. Corrige-le si le patron utilise un autre montant.</p></div>
      <div class="btns"><button class="btn" type="submit">Commencer</button><button class="btn quiet" type="button" data-act="skipSetup">Plus tard</button></div></form>`);
  }
  function submitSetup() {
    const s = state.settings;
    const start = $('#uStart').value;
    const rate = parseFloat($('#uRate').value);
    if (!start) return toast('Indique ton premier jour de travail.');
    s.trackStart = start;
    s.salaryBase = L.fmt(L.parse(start) - 1);
    s.transportCredit = 0;
    s.rateOverride = rate > 0 && Math.abs(rate - s.monthly / s.divisor) > 0.004 ? L.round2(rate) : null;
    s.setupDone = true;
    save();
    closeSheet();
    render();
  }

  // ---------- Événements ----------
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    switch (act) {
      case 'tab':
        view = el.dataset.v;
        render();
        window.scrollTo(0, 0);
        break;
      case 'openChat':
        openChat();
        break;
      case 'closeChat':
        closeChat();
        break;
      case 'clearChat':
        chatHistory = [];
        renderChatStream();
        toast('Conversation effacée');
        break;
      case 'prompt':
        sendChatQuestion(el.dataset.q);
        break;
      case 'add':
        paymentSheet(null);
        break;
      case 'edit':
        paymentSheet(state.payments.find((p) => p.id === el.dataset.id));
        break;
      case 'closeSheet':
        closeSheet();
        break;
      case 'ptype':
        sheetState.type = el.dataset.v;
        syncPaymentType();
        if (!sheetState.touched) {
          const d = parseInt($('#pDays').value, 10);
          const needsDays = sheetState.type === 'salary' || sheetState.type === 'transport';
          $('#pAmount').value = d >= 1 && needsDays ? L.round2(d * rateFor(sheetState.type)) : '';
        }
        break;
      case 'delPay':
        if (confirm('Supprimer ce paiement ?')) {
          state.payments = state.payments.filter((p) => p.id !== sheetState.id);
          save();
          closeSheet();
          render();
          toast('Paiement supprimé');
        }
        break;
      case 'bar':
        selBar = parseInt(el.dataset.i, 10);
        intro = false;
        render();
        break;
      case 'filter':
        histFilter = el.dataset.v;
        render();
        break;
      case 'prev':
      case 'next': {
        cal.m += act === 'next' ? 1 : -1;
        if (cal.m < 0) { cal.m = 11; cal.y--; }
        if (cal.m > 11) { cal.m = 0; cal.y++; }
        render();
        break;
      }
      case 'day':
        daySheet(el.dataset.d);
        break;
      case 'daySet':
        setDay(el.dataset.d, el.dataset.v);
        break;
      case 'anchor':
        state.settings.altAnchor = el.dataset.v;
        delete state.overrides[state.settings.altStart];
        save();
        render();
        toast('Planning 12x36 enregistré');
        break;
      case 'export': {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'mes-revenus-' + L.fmt(L.todayNum()) + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        break;
      }
      case 'import':
        $('#importFile').click();
        break;
      case 'reset':
        if (confirm('Effacer tous les paiements et réglages de ce téléphone ? Cette action est définitive.')) {
          localStorage.removeItem(KEY);
          state = L.defaults(L.todayNum());
          save();
          render();
          setupSheet();
        }
        break;
      case 'skipSetup':
        state.settings.setupDone = true;
        save();
        closeSheet();
        break;
    }
  });

  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.id === 'payForm') return submitPayment();
    if (e.target.id === 'setupForm') return submitSetup();
    if (e.target.id === 'chatComposer') {
      const input = $('#chatField');
      const q = (input?.value || '').trim();
      if (!q) return;
      input.value = '';
      await sendChatQuestion(q);
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.dataset && e.target.dataset.ai) {
      const cfg = loadAiCfg();
      cfg[e.target.dataset.ai] = e.target.value.trim();
      saveAiCfg(cfg);
      return;
    }
    if (!sheetState) return;
    if (e.target.id === 'pAmount') sheetState.touched = true;
    if (e.target.id === 'pDays' && !sheetState.touched) {
      const d = parseInt(e.target.value, 10);
      $('#pAmount').value = d >= 1 ? L.round2(d * rateFor(sheetState.type)) : '';
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.id === 'importFile') {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const data = JSON.parse(r.result);
          if (!data || !Array.isArray(data.payments)) throw new Error('format');
          if (!confirm('Remplacer les données actuelles par cette sauvegarde ?')) return;
          state = migrate(data);
          save();
          render();
          toast('Sauvegarde importée');
        } catch (err) {
          toast("Ce fichier n'est pas une sauvegarde valide.");
        }
      };
      r.readAsText(f);
      return;
    }
    const k = e.target.dataset && e.target.dataset.set;
    if (!k) return;
    const s = state.settings;
    let v = e.target.value;
    if (k === 'startDate') {
      if (!v) return render();
      s.trackStart = v;
      s.salaryBase = L.fmt(L.parse(v) - 1);
      save();
      render();
      return;
    }
    if (['monthly', 'divisor', 'transport', 'transportCredit'].includes(k)) {
      v = parseFloat(v);
      if (!(v >= 0) || (k === 'divisor' && v < 1)) return render();
    } else if (k === 'rateOverride') {
      v = v === '' ? null : parseFloat(v);
      if (v !== null && !(v > 0)) v = null;
    } else if (k === 'restWeekday') {
      v = parseInt(v, 10);
    } else if (k === 'altAnchor') {
      v = v || null;
    } else if (!v) {
      return render();
    }
    s[k] = v;
    save();
    render();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && $('#sheet').hidden && !chatOpen) render();
  });

  // ---------- Démarrage ----------
  render();
  if (!state.settings.setupDone) setupSheet();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
