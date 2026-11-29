// Token Radar dashboard, plain script, no network. It reads window.RADAR (data.js) and
// renders the board, the filters and a per-protocol detail drawer. Every byte shown
// comes from data.js.
(() => {
  const DATA = window.RADAR;
  if (!DATA) return;
  const mount = document.getElementById('board');
  const view = { q: '', category: 'all', chain: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, watchlistOnly: false, sandbox: null, detailTab: 'overview', pins: [], dense: false };

  const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const fmtUsd = (n) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFmt.format(n);
  };
  const fmtPct = (n) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  };
  const fmtAge = (days) => {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  };

  // The model, run again in the page: a row is recomputed from the snapshot figures and
  // checked against the number board.json carries, so the page's code and the board's data
  // are visibly the same arithmetic.
  const recompute = (row, model) => {
    const growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d ?? 0));
    const growthMult = 1 + (growth / 100) * model.growth_weight;
    const age = row.age_days ?? model.unknown_age_days;
    const maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthMult * maturity));
  };

  // Tiny element builder: h('div', {class: 'x', text: 'y'}, child, [more]) — attrs named
  // class/text/html set properties, on* attrs become listeners, the rest are attributes.
  const h = (tag, attrs, ...kids) => {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (v !== null && v !== undefined) node.setAttribute(k, v);
      }
    }
    for (const kid of kids) {
      if (kid === null || kid === undefined) continue;
      if (Array.isArray(kid)) kid.forEach((c) => { if (c) node.appendChild(c); });
      else if (typeof kid === 'string') node.appendChild(document.createTextNode(kid));
      else node.appendChild(kid);
    }
    return node;
  };

  // A farm step as the model wrote it — "action Cost: … Time: … Risk: …" — split back
  // into its parts, so the Farm plan tab can show each step's risk on its own line.
  const parseStep = (s) => {
    const costAt = s.indexOf(' Cost: ');
    const timeAt = s.indexOf(' Time: ');
    const riskAt = s.indexOf(' Risk: ');
    const action = costAt >= 0 ? s.slice(0, costAt) : s;
    const cost = costAt >= 0 && timeAt > costAt ? s.slice(costAt + 7, timeAt).replace(/\.$/, '') : '';
    const time = timeAt >= 0 && riskAt > timeAt ? s.slice(timeAt + 7, riskAt).replace(/\.$/, '') : '';
    const risk = riskAt >= 0 ? s.slice(riskAt + 7).replace(/\.$/, '') : '';
    return { action, cost, time, risk };
  };

  // The plan's capital, read off the steps themselves: every "$N of capital" the steps
  // name, so the total is the plan's own numbers and the compare view can reuse it.
  const capitalParts = (steps) => (steps || []).flatMap((s) => [...s.matchAll(/\$([\d,]+) of capital/g)].map((m) => Number(m[1].replace(/,/g, ''))));
  const capitalTotal = (steps) => capitalParts(steps).reduce((a, n) => a + n, 0);

  // The plan's rollup: the total capital across its positions and the hold it asks for.
  const planRollup = (steps) => {
    const parts = capitalParts(steps);
    const total = parts.reduce((a, n) => a + n, 0);
    if (total <= 0) return null;
    const holdMatch = (steps || []).join(' ').match(/at least (\d+) days/);
    return 'Plan total: $' + total.toLocaleString('en-US') + ' of capital across ' + parts.length + ' position' + (parts.length === 1 ? '' : 's') + (holdMatch ? ' · hold at least ' + holdMatch[1] + ' days' : '') + '.';
  };

  // The farm plan is the one main.ts wrote to board.json for this row (row.farm_steps), so
  // the detail view and the board are the same plan by construction, not a second copy.

  const readHash = () => {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    const params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
  };
  const writeHash = () => {
    const params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.selected) params.set('p', view.selected);
    const next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  };

  const visibleRows = () => {
    const q = view.q.trim().toLowerCase();
    const watchlist = new Set(DATA.watchlist || []);
    return DATA.rows.filter((r) => {
      if (view.watchlistOnly && !watchlist.has(r.slug)) return false;
      if (view.category !== 'all' && r.category !== view.category) return false;
      if (view.chain !== 'all' && !(r.chains || []).includes(view.chain)) return false;
      if (!q) return true;
      const hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  };
  // The sandbox model: the dashboard's own constants, or the reader's, when the reader
  // moves a slider. The maturity range follows the floor so a fully mature protocol is
  // always worth 1.0, whatever floor the reader picks.
  const sandboxModel = () => {
    if (!view.sandbox) return null;
    const m = DATA.model;
    return { ...m, base_multiple: view.sandbox.base, growth_weight: view.sandbox.growth, maturity_floor: view.sandbox.floor, maturity_range: 1 - view.sandbox.floor };
  };
  const displayValue = (row) => {
    const sm = sandboxModel();
    return sm ? recompute(row, sm) : row.implied_value_usd;
  };
  const sortedRows = (list) => {
    const key = view.sort;
    return list.slice().sort((a, b) => {
      let av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = displayValue(a); bv = displayValue(b); }
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  };

  const header = () => h('header', { class: 'top' },
    h('div', { class: 'brand' }, h('span', { class: 'mark' }), h('span', { class: 'brand-name', text: 'Token Radar' })),
    h('div', { class: 'top-meta' },
      h('span', { text: 'Snapshot ' + DATA.as_of }),
      h('span', { text: 'DefiLlama protocol index' }),
      h('span', { text: DATA.model_version + ' model' }),
      h('button', { type: 'button', class: 'button', text: 'Jump to a protocol  ⌘K', onclick: openPalette })
    )
  );

  // Section rail: sticky links to each part of the page.
  const rail = () => h('nav', { class: 'rail', 'aria-label': 'Page sections' },
    h('a', { href: '#board-panel', text: 'Board' }),
    h('a', { href: '#cats', text: 'Value by category' }),
    h('a', { href: '#sandbox', text: 'Model sandbox' }),
    h('a', { href: '#model', text: 'How the value is computed' })
  );

  const lede = () => h('section', { class: 'lede' },
    h('div', null,
      h('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
      h('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' more rankable pre-token protocols by TVL, most of them below that floor — including the wrapped, staked and bridged products the watchlist leaves out. Centralised exchanges are set aside. Implied value is a model, not a promise.' })
    ),
    h('div', { class: 'facts' },
      h('div', { class: 'fact' }, h('span', { text: 'Watchlist covered' }), h('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
      h('div', { class: 'fact' }, h('span', { text: 'Pre-token rows scored' }), h('b', { text: String(DATA.board_size) })),
      h('div', { class: 'fact' }, h('span', { text: 'Early rows beyond the watchlist' }), h('b', { text: String(DATA.early_size) })),
      h('div', { class: 'fact' }, h('span', { text: 'Early rows below the $50M floor' }), h('b', { text: String(DATA.early_below_floor) })),
      h('div', { class: 'fact' }, h('span', { text: 'Live-token protocols set aside' }), h('b', { text: String(DATA.live_size) })),
      h('div', { class: 'fact' }, h('span', { text: 'Median implied value' }), h('b', { text: fmtUsd(DATA.rows[Math.floor(DATA.rows.length / 2)].implied_value_usd) })),
      h('div', { class: 'fact' }, h('span', { text: 'Total implied value' }), h('b', { text: fmtUsd(DATA.rows.reduce((a, r) => a + r.implied_value_usd, 0)) }))
    )
  );

  // The formula, stated on the board itself, with the calibrated constants filled in.
  const formulaStrip = () => {
    const m = DATA.model;
    return h('p', { class: 'strip' },
      h('span', { class: 'strip-formula num', text: 'implied = TVL x ' + m.base_multiple + ' x (1 + growth x ' + m.growth_weight + ') x maturity' }),
      h('span', { text: 'Change the constants in the model sandbox below and the board re-ranks live.' })
    );
  };

  // Top signals: the three readings the board's own figures give at a glance — the
  // fastest-growing protocol among the top fifty, the youngest protocol with no token,
  // and the largest TVL on the board. Each opens its protocol's detail view.
  const signalsStrip = () => {
    const top50 = DATA.rows.slice(0, 50);
    const grown = top50.filter((r) => r.change_7d !== null).sort((a, b) => b.change_7d - a.change_7d)[0];
    const youngest = DATA.rows.filter((r) => r.age_days !== null).sort((a, b) => a.age_days - b.age_days)[0];
    const biggest = DATA.rows.slice().sort((a, b) => b.tvl_usd - a.tvl_usd)[0];
    const signal = (label, row, detail) => h('button', { type: 'button', class: 'signal', onclick: () => openDetail(row.slug) },
      h('span', { class: 'signal-label', text: label }),
      h('b', { text: row.name }),
      h('span', { class: 'num', text: detail })
    );
    return h('section', { class: 'signals', 'aria-label': 'Top signals' },
      h('span', { class: 'signals-title', text: 'Top signals' }),
      grown ? signal('Fastest growing · 7d', grown, fmtPct(grown.change_7d)) : null,
      youngest ? signal('Youngest · no token', youngest, fmtAge(youngest.age_days)) : null,
      biggest ? signal('Largest TVL', biggest, fmtUsd(biggest.tvl_usd)) : null
    );
  };

  // Pins: a row pinned from the table or the detail view stays in this strip, and the
  // compare dialog sets the pinned rows side by side on the same figures. Four pins at
  // most, so the comparison stays readable.
  const MAX_PINS = 4;
  const togglePin = (slug) => {
    const at = view.pins.indexOf(slug);
    if (at >= 0) view.pins.splice(at, 1);
    else if (view.pins.length < MAX_PINS) view.pins.push(slug);
    render();
    if (view.selected) openDetail(view.selected);
  };
  const pinnedRows = () => view.pins.map((s) => DATA.rows.filter((r) => r.slug === s)[0]).filter(Boolean);

  const compareDialog = h('dialog', { class: 'compare', id: 'compare', 'aria-labelledby': 'compare-title' });
  const openCompare = () => {
    const rows = pinnedRows();
    if (rows.length < 2) return;
    compareDialog.textContent = '';
    compareDialog.appendChild(h('div', { class: 'detail-head' },
      h('div', null,
        h('span', { class: 'brand-name', text: rows.length + ' pinned protocols, side by side' }),
        h('h2', { id: 'compare-title', text: 'Compare pinned rows' })
      ),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close comparison', text: 'Close', onclick: () => compareDialog.close() })
    ));
    const fact = (label, fn) => h('tr', null, h('th', { scope: 'row', text: label }), rows.map((r) => h('td', { class: 'num', text: fn(r) })));
    compareDialog.appendChild(h('div', { class: 'table-wrap' },
      h('table', { class: 'compare-table' },
        h('thead', null, h('tr', null, h('th', { scope: 'col', text: '' }), rows.map((r) => h('th', { scope: 'col', text: '#' + r.rank + ' ' + r.name })))),
        h('tbody', null,
          fact('Implied value', (r) => fmtUsd(r.implied_value_usd)),
          fact('TVL', (r) => fmtUsd(r.tvl_usd)),
          fact('Seven-day growth', (r) => fmtPct(r.change_7d)),
          fact('Age with no token', (r) => fmtAge(r.age_days)),
          fact('Category', (r) => r.category || 'Other'),
          fact('Chains', (r) => (r.chains || []).join(', ') || '—'),
          fact('Farm capital', (r) => { const t = capitalTotal(r.farm_steps); return t > 0 ? '$' + t.toLocaleString('en-US') : '—'; })
        )
      )
    ));
    compareDialog.appendChild(h('p', { class: 'sub', text: 'Same model, same snapshot: the figures above are the board rows themselves, so the comparison is the ranking, not a second opinion.' }));
    if (typeof compareDialog.showModal === 'function') { if (!compareDialog.open) compareDialog.showModal(); }
    else compareDialog.setAttribute('open', '');
  };

  // The command palette: Ctrl+K (or Cmd+K) jumps to any protocol by name, slug or
  // category, or runs a board command — watchlist only, CSV export, compare, reset
  // the sandbox. Arrow keys move, Enter runs, Esc closes. It searches the same
  // rows the board shows, so a palette hit and a table row are never different.
  const palette = h('dialog', { class: 'palette', id: 'palette', 'aria-labelledby': 'palette-title' });
  let palItems = [];
  let palIndex = 0;
  const palCommands = () => [
    { label: 'Show the pre-token board', hint: 'board', run: () => { view.tab = 'pre-token'; render(); } },
    { label: 'Show the live-token table', hint: 'live tokens', run: () => { view.tab = 'live'; render(); } },
    { label: (view.watchlistOnly ? 'Show all rows (watchlist only is on)' : 'Show the watchlist only'), hint: 'filter', run: () => { view.watchlistOnly = !view.watchlistOnly; render(); } },
    { label: 'Export the filtered board as CSV', hint: 'download', run: exportCsv },
    { label: 'Compare the pinned protocols', hint: 'pins', run: openCompare },
    { label: 'Reset the model sandbox', hint: 'model', run: () => { view.sandbox = null; render(); } }
  ];
  const renderPalette = () => {
    const input = document.getElementById('pal-q');
    const q = (input ? input.value : '').trim().toLowerCase();
    const matches = (r) => !q || [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    const rows = DATA.rows.filter(matches).slice(0, 8).map((r) => ({ kind: 'row', slug: r.slug, label: r.name, hint: '#' + r.rank + ' · ' + (r.category || 'Other') + ' · ' + fmtUsd(r.implied_value_usd) }));
    const cmds = palCommands().filter((c) => !q || (c.label + ' ' + c.hint).toLowerCase().indexOf(q) >= 0).map((c) => ({ kind: 'cmd', label: c.label, hint: c.hint, run: c.run }));
    palItems = rows.concat(cmds);
    if (palIndex >= palItems.length) palIndex = Math.max(0, palItems.length - 1);
    const list = document.getElementById('pal-list');
    if (!list) return;
    list.textContent = '';
    if (palItems.length === 0) {
      list.appendChild(h('li', { class: 'pal-empty sub', text: 'Nothing matches "' + q + '". Try a protocol name, a category or a chain.' }));
      return;
    }
    palItems.forEach((item, i) => {
      list.appendChild(h('li', null, h('button', {
        type: 'button', class: 'pal-row', role: 'option', 'aria-selected': i === palIndex ? 'true' : 'false',
        onclick: () => runPalette(i),
        onmousemove: () => { if (palIndex !== i) { palIndex = i; renderPalette(); } }
      },
        h('span', { class: 'num', text: item.kind === 'row' ? item.hint.split(' · ')[0] : '⌘' }),
        h('b', { text: item.label }),
        h('span', { class: 'num', text: item.kind === 'row' ? item.hint.split(' · ').slice(1).join(' · ') : item.hint })
      )));
    });
  };
  const runPalette = (i) => {
    const item = palItems[i];
    if (!item) return;
    palette.close();
    if (item.kind === 'row') openDetail(item.slug);
    else item.run();
  };
  const openPalette = () => {
    palIndex = 0;
    palette.textContent = '';
    palette.appendChild(h('div', { class: 'detail-head' },
      h('h2', { id: 'palette-title', text: 'Jump to a protocol' }),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close the palette', text: 'Close', onclick: () => palette.close() })
    ));
    const input = h('input', { type: 'search', id: 'pal-q', placeholder: 'Type a protocol, category or chain — or a command', 'aria-label': 'Search protocols and commands', autocomplete: 'off' });
    input.addEventListener('input', () => { palIndex = 0; renderPalette(); });
    palette.appendChild(input);
    palette.appendChild(h('ul', { class: 'pal-list', id: 'pal-list', role: 'listbox' }));
    palette.appendChild(h('p', { class: 'pal-hint', text: '↑ ↓ to move · Enter to open · Esc to close · Ctrl+K opens this palette anywhere on the board.' }));
    if (typeof palette.showModal === 'function') { if (!palette.open) palette.showModal(); }
    else palette.setAttribute('open', '');
    renderPalette();
    input.focus();
  };
  palette.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); palIndex = Math.min(palItems.length - 1, palIndex + 1); renderPalette(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); palIndex = Math.max(0, palIndex - 1); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(palIndex); }
  });

  const pinnedStrip = () => {
    const rows = pinnedRows();
    return h('section', { class: 'pinned', 'aria-label': 'Pinned for compare' },
      h('span', { class: 'pinned-title', text: 'Pinned for compare' }),
      rows.length === 0
        ? h('span', { class: 'sub', text: 'None yet — pin a row (☆) to compare protocols side by side, up to four.' })
        : h('span', { class: 'pinned-chips' }, rows.map((r) => h('span', { class: 'chip' },
            h('button', { type: 'button', text: '#' + r.rank + ' ' + r.name, onclick: () => openDetail(r.slug) }),
            h('button', { type: 'button', class: 'chip-x', 'aria-label': 'Unpin ' + r.name, text: '×', onclick: () => togglePin(r.slug) })
          ))),
      rows.length >= 2 ? h('button', { class: 'button primary', type: 'button', text: 'Compare ' + rows.length, onclick: openCompare }) : null
    );
  };

  const exportCsv = () => {
    const list = sortedRows(visibleRows());
    const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
    const lines = ['rank,protocol,category,chains,tvl_usd,change_7d,age_days,implied_value_usd'];
    list.forEach((r) => lines.push([r.rank, esc(r.name), esc(r.category || ''), esc((r.chains || []).join(';')), r.tvl_usd, r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days, r.implied_value_usd].join(',')));
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar-board.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const controls = () => {
    const categories = [...new Set(DATA.rows.map((r) => r.category || 'Other'))].sort();
    const search = h('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', () => { view.q = search.value; writeHash(); render(); });
    const select = h('select', { id: 'category', 'aria-label': 'Filter by category' },
      h('option', { value: 'all', text: 'All categories' }),
      categories.map((c) => h('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }))
    );
    select.addEventListener('change', () => { view.category = select.value; writeHash(); render(); });
    const chainCounts = {};
    DATA.rows.forEach((r) => (r.chains || []).forEach((c) => { chainCounts[c] = (chainCounts[c] || 0) + 1; }));
    const chains = Object.keys(chainCounts).sort((a, b) => chainCounts[b] - chainCounts[a]);
    const chainSelect = h('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      h('option', { value: 'all', text: 'All chains' }),
      chains.map((c) => h('option', { value: c, text: c + ' (' + chainCounts[c] + ')', selected: c === view.chain ? 'selected' : null }))
    );
    chainSelect.addEventListener('change', () => { view.chain = chainSelect.value; writeHash(); render(); });
    const pre = h('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: () => { view.tab = 'pre-token'; render(); } });
    const live = h('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: () => { view.tab = 'live'; render(); } });
    const watchlistOnly = h('button', { type: 'button', class: 'button toggle', 'aria-pressed': view.watchlistOnly ? 'true' : 'false', text: 'Watchlist only', onclick: () => { view.watchlistOnly = !view.watchlistOnly; render(); } });
    const csv = h('button', { type: 'button', class: 'button', text: 'Export CSV', onclick: exportCsv });
    const denseOff = h('button', { type: 'button', 'aria-pressed': !view.dense ? 'true' : 'false', text: 'Comfortable', onclick: () => { view.dense = false; render(); } });
    const denseOn = h('button', { type: 'button', 'aria-pressed': view.dense ? 'true' : 'false', text: 'Compact', onclick: () => { view.dense = true; render(); } });
    return h('div', { class: 'controls' },
      h('div', { class: 'field' }, h('label', { for: 'q', text: 'Search' }), search),
      h('div', { class: 'field' }, h('label', { for: 'category', text: 'Category' }), select),
      h('div', { class: 'field' }, h('label', { for: 'chain', text: 'Chain' }), chainSelect),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Token status' }), h('div', { class: 'tabs' }, pre, live)),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Density' }), h('div', { class: 'tabs' }, denseOff, denseOn)),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Board tools' }), h('div', { class: 'tools' }, watchlistOnly, csv)),
      h('span', { class: 'count', text: view.tab === 'pre-token' ? visibleRows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  };

  const sortHeader = (key, label) => h('th', { scope: 'col' },
    h('button', {
      type: 'button',
      onclick: () => {
        if (view.sort === key) view.dir = -view.dir;
        else { view.sort = key; view.dir = -1; }
        render();
      }
    },
      label,
      view.sort === key ? h('span', { 'aria-hidden': 'true', text: view.dir < 0 ? ' v' : ' ^' }) : null
    )
  );

  // Per-category distribution of implied value: for every category on the board, how
  // many pre-token protocols it holds and the median implied value among them. The
  // median is computed here from the same rows the board shows, so the panel and the
  // table can never disagree. Selecting a row filters the board to that category.
  const median = (values) => {
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  };

  const categoryBreakdown = () => {
    const byCategory = {};
    DATA.rows.forEach((r) => {
      const c = r.category || 'Other';
      (byCategory[c] = byCategory[c] || []).push(r.implied_value_usd);
    });
    const stats = Object.keys(byCategory).sort((a, b) => median(byCategory[b]) - median(byCategory[a])).map((c) => ({
      category: c,
      count: byCategory[c].length,
      median: median(byCategory[c])
    }));
    const maxMedian = stats[0] ? stats[0].median : 1;
    return h('section', { class: 'panel cats', id: 'cats', 'aria-label': 'Implied value by category' },
      h('div', { class: 'cats-head' },
        h('h2', { text: 'Value by category' }),
        h('p', { class: 'sub', text: 'Median implied value and protocol count per category across the whole pre-token board. Select a category to filter the board.' })
      ),
      h('ul', { class: 'cats-list' }, stats.map((s) => h('li', null,
        h('button', {
          type: 'button', class: 'cat-row', 'aria-pressed': view.category === s.category ? 'true' : 'false',
          onclick: () => { view.category = view.category === s.category ? 'all' : s.category; writeHash(); render(); }
        },
          h('span', { class: 'cat-name', text: s.category }),
          h('span', { class: 'cat-count num', text: s.count + ' protocol' + (s.count === 1 ? '' : 's') }),
          h('span', { class: 'cat-bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.max(3, Math.round((s.median / maxMedian) * 100)) + '%' })),
          h('span', { class: 'cat-median num', text: 'median ' + fmtUsd(s.median) })
        )
      )))
    );
  };

  const spotlight = () => {
    const top = DATA.rows.slice(0, 3);
    return h('section', { class: 'spotlight', 'aria-label': 'Top three by implied value' },
      top.map((r) => h('article', {
        class: 'spot-card', tabindex: '0',
        onclick: () => openDetail(r.slug),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        h('div', { class: 'spot-rank', text: '#' + r.rank }),
        h('h3', { text: r.name }),
        h('p', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains[0] : 'an unnamed chain') }),
        h('div', { class: 'spot-value num', text: fmtUsd(r.implied_value_usd) }),
        h('p', { class: 'sub', text: 'TVL ' + fmtUsd(r.tvl_usd) + ' · 7d ' + fmtPct(r.change_7d) + ' · ' + fmtAge(r.age_days) + ' with no token' })
      ))
    );
  };

  const boardTable = () => {
    const sm = sandboxModel();
    const list = sortedRows(visibleRows());
    if (list.length === 0) {
      return h('div', { class: 'panel' }, h('div', { class: 'empty' },
        h('h2', { text: 'No protocol matches that filter' }),
        h('p', { text: 'Clear the search or pick another category to see the board again.' }),
        h('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: () => { view.q = ''; view.category = 'all'; view.chain = 'all'; writeHash(); render(); } })
      ));
    }
    const max = displayValue(list[0]) || 1;
    const tbody = h('tbody');
    list.forEach((r, i) => {
      const growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      const growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      const pinned = view.pins.indexOf(r.slug) >= 0;
      const tr = h('tr', {
        'data-selected': view.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: () => openDetail(r.slug),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        h('td', { class: 'num', text: String(sm ? i + 1 : r.rank) }),
        h('td', null, h('div', { class: 'name' },
          h('b', { text: r.name }),
          h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        h('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        h('td', { class: 'num ' + growthClass, text: growth }),
        h('td', { class: 'num', text: fmtAge(r.age_days) }),
        h('td', null, h('div', { class: 'implied' },
          h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.max(3, Math.round((displayValue(r) / max) * 100)) + '%' })),
          h('span', { class: 'num', text: fmtUsd(displayValue(r)) })
        )),
        h('td', null, h('span', { class: 'status', text: 'no token' })),
        h('td', null, h('button', {
          type: 'button', class: 'pin-btn', 'aria-pressed': pinned ? 'true' : 'false',
          'aria-label': (pinned ? 'Unpin ' : 'Pin ') + r.name + ' for compare', text: pinned ? '★' : '☆',
          onclick: (e) => { e.stopPropagation(); togglePin(r.slug); }
        }))
      );
      tbody.appendChild(tr);
    });
    const panel = h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: sm ? 'Sandbox re-ranking: strongest sandbox value first. Select a row for its model and farm plan.' : 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          h('thead', null, h('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            h('th', { scope: 'col', text: 'Token' }),
            h('th', { scope: 'col', text: 'Pin' })
          )),
          tbody
        )
      )
    );
    if (!sm) return panel;
    return h('div', null,
      h('p', { class: 'banner' },
        h('span', { text: 'Sandbox re-ranking: base ' + sm.base_multiple.toFixed(2) + ' · growth weight ' + sm.growth_weight.toFixed(2) + ' · maturity floor ' + sm.maturity_floor.toFixed(2) + '. ' + sandboxResultText() + ' These ranks and values are the sandbox model, not the board. ' }),
        h('button', { class: 'button', type: 'button', text: 'Reset', onclick: () => { view.sandbox = null; render(); } })
      ),
      panel
    );
  };

  // What the reader's sandbox does to the board: how many rows move, and the new top three.
  const sandboxResultText = () => {
    const sm = sandboxModel();
    if (!sm) return 'Move a slider to re-rank the board with your own constants. Until then the board keeps the calibrated model.';
    const re = DATA.rows.map((r) => ({ slug: r.slug, name: r.name, v: recompute(r, sm) })).sort((a, b) => b.v - a.v || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    const newRank = {};
    re.forEach((x, i) => { newRank[x.slug] = i + 1; });
    const moved = DATA.rows.filter((r) => newRank[r.slug] !== r.rank).length;
    return moved + ' of ' + DATA.rows.length + ' rows change rank. New top three: ' + re.slice(0, 3).map((x) => x.name).join(', ') + '.';
  };

  // Rebuild only the board panel and the sandbox readout, so a slider keeps its focus
  // while the reader drags it.
  const refreshBoard = () => {
    const panel = document.getElementById('board-panel');
    if (panel) { panel.textContent = ''; panel.appendChild(boardTable()); }
    const res = document.getElementById('sandbox-result');
    if (res) res.textContent = sandboxResultText();
  };

  // The model sandbox: three sliders that re-run the implied-value model live. The table
  // re-ranks on every move; the calibrated model is one reset away.
  const sandboxSection = () => {
    const m = DATA.model;
    const s = view.sandbox || { base: m.base_multiple, growth: m.growth_weight, floor: m.maturity_floor };
    const readSliders = () => {
      const base = Number(document.getElementById('sand-base').value);
      const growth = Number(document.getElementById('sand-growth').value);
      const floor = Number(document.getElementById('sand-floor').value);
      view.sandbox = { base, growth, floor };
      document.getElementById('sand-base-val').textContent = base.toFixed(4);
      document.getElementById('sand-growth-val').textContent = growth.toFixed(2);
      document.getElementById('sand-floor-val').textContent = floor.toFixed(2);
      refreshBoard();
    };
    const slider = (id, label, min, max, step, value, valId, digits) => h('label', { class: 'sand-field' },
      h('span', { text: label }),
      h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label, oninput: readSliders }),
      h('b', { class: 'num', id: valId, text: value.toFixed(digits) })
    );
    return h('section', { class: 'panel sandbox', id: 'sandbox', 'aria-label': 'Model sandbox' },
      h('div', { class: 'cats-head' },
        h('h2', { text: 'Model sandbox' }),
        h('p', { class: 'sub', text: 'Re-run the implied-value model with your own constants. The board re-ranks live; the calibrated model is the default.' })
      ),
      h('div', { class: 'sand-sliders' },
        slider('sand-base', 'Base multiple (median mcap / TVL)', 0.05, 0.6, 0.001, s.base, 'sand-base-val', 4),
        slider('sand-growth', 'Growth weight', 0, 1, 0.05, s.growth, 'sand-growth-val', 2),
        slider('sand-floor', 'Maturity floor', 0.3, 0.8, 0.05, s.floor, 'sand-floor-val', 2)
      ),
      h('p', { class: 'sub', id: 'sandbox-result', text: sandboxResultText() }),
      h('button', { class: 'button', type: 'button', text: 'Reset to the calibrated model', onclick: () => { view.sandbox = null; render(); } })
    );
  };

  const liveTable = () => {
    const tbody = h('tbody');
    DATA.live.forEach((r) => {
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num', text: 'live' }),
        h('td', null, h('div', { class: 'name' }, h('b', { text: r.name }), h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        h('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        h('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        h('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        h('td', null, h('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Status' }), h('th', { scope: 'col', text: 'Protocol' }), h('th', { scope: 'col', text: 'TVL' }), h('th', { scope: 'col', text: '7d' }), h('th', { scope: 'col', text: 'Market cap' }), h('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  };

  const modelPanel = () => {
    const m = DATA.model;
    return h('section', { class: 'panel model', id: 'model' },
      h('h2', { text: 'How implied value is computed' }),
      h('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      h('div', { class: 'formula' },
        `implied = round( tvl_usd x ${m.base_multiple} x (1 + clamp(change_7d, ${m.growth_floor}, ${m.growth_cap}) / 100 x ${m.growth_weight}) x (${m.maturity_floor} + min(age_days, ${m.maturity_days}) / ${m.maturity_days} x ${m.maturity_range}) )`
      ),
      h('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. The early radar is every other rankable pre-token protocol, by TVL, and the live-token protocols are set aside with their market caps shown.' }),
      h('p', { class: 'sub', text: 'Calibration: the base multiple ' + m.base_multiple + ' is the median market-cap / TVL ratio of the ' + DATA.comparables.n + ' live-token protocols in this snapshot (p25 ' + DATA.comparables.p25_ratio + ', p75 ' + DATA.comparables.p75_ratio + '), recomputed on every run. It is a comparables estimate, not a price, and it is the same for every protocol: no name is special-cased.' }),
      h('p', { class: 'sub', text: 'Centralised exchanges are set aside: an exchange account is not an on-chain position to farm. Wrapped, staked and bridged products are ranked, and their detail view says the underlying token already trades.' })
    );
  };

  // A wrapped, staked or bridged product of a token that already trades: the same rule
  // the model uses, so the detail view and the board never disagree about it.
  const WRAPPED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
  const isWrappedProduct = (row) => (row.category !== null && WRAPPED_CATEGORIES.has(row.category)) || /\b(wrapped|staked|staking)\b/i.test(row.name) || /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(row.name);

  const dialog = h('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', () => { view.selected = null; writeHash(); });

  // The comparables band for one row: what the row would be worth at the p25, median
  // and p75 multiples of the live-token comparables, holding its growth and maturity
  // fixed, so the reader sees how much of the value is the calibration.
  const comparablesBand = (row) => {
    const c = DATA.comparables;
    const at = (mult) => Math.max(1, Math.round(row.tvl_usd * mult * row.growth_multiplier * row.maturity_multiplier));
    return h('div', { class: 'band' },
      h('div', null, h('span', { text: 'At the p25 multiple (' + c.p25_ratio + ')' }), h('b', { class: 'num', text: fmtUsd(at(c.p25_ratio)) })),
      h('div', { class: 'band-mid' }, h('span', { text: 'At the median multiple (' + c.median_ratio + ') — this row' }), h('b', { class: 'num', text: fmtUsd(at(c.median_ratio)) })),
      h('div', null, h('span', { text: 'At the p75 multiple (' + c.p75_ratio + ')' }), h('b', { class: 'num', text: fmtUsd(at(c.p75_ratio)) }))
    );
  };

  // One tab of the detail drawer: Overview (the figures and the plan in short), Model
  // (the full equation and the comparables band) or Farm plan (the steps, each with its
  // cost, time and risk). The equation line above the tabs stays visible on every tab.
  const detailTabContent = (row) => {
    const steps = row.farm_steps || [];
    if (view.detailTab === 'model') {
      return h('div', null,
        h('section', { class: 'detail-section' },
          h('h3', { text: 'Implied value' }),
          h('div', { class: 'equation' },
            h('div', null, h('span', { text: 'TVL' }), h('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
            h('div', null, h('span', { text: 'Seven-day growth' }), h('b', { class: 'num', text: fmtPct(row.change_7d) })),
            h('div', null, h('span', { text: 'Age with no token' }), h('b', { class: 'num', text: fmtAge(row.age_days) })),
            h('div', null, h('span', { text: 'Growth multiplier' }), h('b', { class: 'num', text: String(row.growth_multiplier) })),
            h('div', null, h('span', { text: 'Maturity multiplier' }), h('b', { class: 'num', text: String(row.maturity_multiplier) })),
            h('div', null, h('span', { text: 'Implied value' }), h('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
          ),
          h('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recompute(row, DATA.model)) + (recompute(row, DATA.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
        ),
        h('section', { class: 'detail-section' },
          h('h3', { text: 'Comparables band' }),
          h('p', { class: 'sub', text: 'The base multiple ' + DATA.model.base_multiple + ' is the median market-cap / TVL ratio of the ' + DATA.comparables.n + ' live-token protocols in this snapshot (p25 ' + DATA.comparables.p25_ratio + ', p75 ' + DATA.comparables.p75_ratio + '). The band below holds this row\u2019s growth and maturity fixed and moves only the multiple, so the reader sees how much of the value is the calibration and how much is the protocol.' }),
          comparablesBand(row)
        )
      );
    }
    if (view.detailTab === 'farm') {
      const rollup = planRollup(steps);
      return h('section', { class: 'detail-section' },
        h('h3', { text: 'Farm plan' }),
        rollup ? h('p', { class: 'rollup', text: rollup }) : null,
        h('ol', { class: 'steps' }, steps.map((s) => {
          const p = parseStep(s);
          return h('li', null,
            h('b', { text: p.action }),
            h('span', { class: 'cost', text: 'Cost: ' + p.cost + '. Time: ' + p.time + '.' }),
            p.risk ? h('span', { class: 'risk', text: 'Risk: ' + p.risk + '.' }) : null
          );
        }))
      );
    }
    const rollup = planRollup(steps);
    return h('div', null,
      h('section', { class: 'detail-section' },
        h('h3', { text: 'At a glance' }),
        h('div', { class: 'equation' },
          h('div', null, h('span', { text: 'TVL' }), h('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
          h('div', null, h('span', { text: 'Seven-day growth' }), h('b', { class: 'num', text: fmtPct(row.change_7d) })),
          h('div', null, h('span', { text: 'Age with no token' }), h('b', { class: 'num', text: fmtAge(row.age_days) })),
          h('div', null, h('span', { text: 'Implied value' }), h('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
        ),
        h('p', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' pre-token rows. The Model tab shows the full equation and the comparables band; the Farm plan tab shows the eight steps, each with its cost, time and risk.' })
      ),
      rollup ? h('section', { class: 'detail-section' }, h('h3', { text: 'Farm plan, in short' }), h('p', { class: 'rollup', text: rollup })) : null
    );
  };

  const openDetail = (slug) => {
    const row = DATA.rows.filter((r) => r.slug === slug)[0];
    if (!row) return;
    view.selected = slug;
    writeHash();
    dialog.textContent = '';
    const pinned = view.pins.indexOf(row.slug) >= 0;
    dialog.appendChild(h('div', { class: 'detail-head' },
      h('div', null,
        h('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        h('h2', { id: 'detail-title', text: row.name }),
        h('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      h('div', { class: 'detail-actions' },
        h('button', { class: 'pin-btn big', type: 'button', 'aria-pressed': pinned ? 'true' : 'false', text: pinned ? '★ Pinned' : '☆ Pin', onclick: () => togglePin(row.slug) }),
        h('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: () => dialog.close() })
      )
    ));
    dialog.appendChild(h('p', { class: 'equation-line num', text: 'TVL ' + fmtUsd(row.tvl_usd) + ' × ' + DATA.model.base_multiple + ' × ' + row.growth_multiplier + ' × ' + row.maturity_multiplier + ' = ' + fmtUsd(row.implied_value_usd) }));
    if (isWrappedProduct(row)) {
      dialog.appendChild(h('p', { class: 'note', text: "Wrapped, staked or bridged product: the underlying token already trades, so this row ranks the product's scale, not a new token launch." }));
    }
    const tabBtn = (key, label) => h('button', { type: 'button', class: 'detail-tab', role: 'tab', 'aria-selected': view.detailTab === key ? 'true' : 'false', text: label, onclick: () => { view.detailTab = key; openDetail(row.slug); } });
    dialog.appendChild(h('div', { class: 'detail-tabs', role: 'tablist' }, tabBtn('overview', 'Overview'), tabBtn('model', 'Model'), tabBtn('farm', 'Farm plan')));
    dialog.appendChild(detailTabContent(row));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  };

  const render = () => {
    mount.textContent = '';
    document.body.classList.toggle('compact', !!view.dense);
    const shell = h('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(rail());
    shell.appendChild(lede());
    if (view.tab === 'pre-token') shell.appendChild(formulaStrip());
    if (view.tab === 'pre-token') shell.appendChild(signalsStrip());
    shell.appendChild(controls());
    if (view.tab === 'pre-token') shell.appendChild(pinnedStrip());
    if (view.tab === 'pre-token' && !view.q && view.category === 'all' && view.chain === 'all' && !view.watchlistOnly) shell.appendChild(spotlight());
    shell.appendChild(h('div', { id: 'board-panel' }, view.tab === 'pre-token' ? boardTable() : liveTable()));
    if (view.tab === 'pre-token') shell.appendChild(categoryBreakdown());
    if (view.tab === 'pre-token') shell.appendChild(sandboxSection());
    if (view.tab === 'pre-token') shell.appendChild(modelPanel());
    mount.appendChild(shell);
    mount.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) mount.appendChild(dialog);
    if (!compareDialog.isConnected) mount.appendChild(compareDialog);
    if (!palette.isConnected) mount.appendChild(palette);
    if (view.selected) openDetail(view.selected);
  };

  readHash();
  render();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dialog.open) dialog.close();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  });
})();
