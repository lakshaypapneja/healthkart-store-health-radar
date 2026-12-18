(() => {
  'use strict';

  const PAGE_SIZE = 30;
  let DATA = null;
  let currentSort = { key: 'r90_low12_count', dir: 'desc' };
  let currentPage = 1;
  let filteredStores = [];
  let charts = {};

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n) {
    if (n == null || Number.isNaN(Number(n))) return '—';
    return Number(n).toLocaleString('en-IN');
  }

  function fmtRating(n) {
    if (n == null || Number.isNaN(Number(n))) return '—';
    return `${Number(n).toFixed(2).replace(/\.00$/, '.0')}★`;
  }

  function fmtDelta(d) {
    if (d == null || Number.isNaN(Number(d))) return '<span class="delta-flat">—</span>';
    const num = Number(d);
    if (num < 0) return `<span class="delta-neg">${num.toFixed(2)}★</span>`;
    if (num > 0) return `<span class="delta-pos">+${num.toFixed(2)}★</span>`;
    return `<span class="delta-flat">0.00★</span>`;
  }

  function bandPill(score, band) {
    const label = band ? band[0].toUpperCase() + band.slice(1) : '—';
    return `<span class="pill pill-${esc(band || 'neutral')}">${esc(score)} · ${esc(label)}</span>`;
  }

  function starsText(n) {
    return '★'.repeat(Math.max(0, Math.min(5, n))) + '☆'.repeat(Math.max(0, 5 - n));
  }

  async function init() {
    try {
      const res = await fetch('data/dashboard-data.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      DATA = await res.json();
      hydrateHeaderAndKpis();
      populateFilters();
      renderSignalPillStrip();
      bindEvents();
      renderCharts();
      applyStoreFilters();
      renderFalling();
      renderCities();
      renderEvidence();
      renderMethodology();
    } catch (err) {
      document.querySelector('.main-content').innerHTML = `
        <div class="card">
          <h2>Failed to load dashboard dataset</h2>
          <p class="card-sub">${esc(err.message)}</p>
        </div>`;
    }
  }

  function hydrateHeaderAndKpis() {
    const { meta, kpis, rating_buckets } = DATA;
    $('sub-store-count').textContent = fmtNum(meta.total_active_stores);
    $('sub-city-count').textContent = fmtNum(meta.cities_count);
    $('pull-date').textContent = meta.snapshot_date;
    $('meta-stores').textContent = `${fmtNum(meta.total_active_stores)} (${meta.cities_count} cities)`;
    $('meta-reviews').textContent = `${fmtNum(meta.total_90d_reviews)} (${meta.apify_scraped_stores} stores)`;

    $('count-stores').textContent = fmtNum(meta.total_active_stores);
    $('count-evidence').textContent = fmtNum(kpis.r90_substantive_complaints);
    $('count-cities').textContent = fmtNum(meta.cities_count);
    $('count-falling').textContent = fmtNum(DATA.falling_fastest.length);

    const compressed = (rating_buckets || [])
      .filter((b) => ['5.0★', '4.9★', '4.8★'].includes(b.label))
      .reduce((a, b) => a + b.count, 0);
    const compressedPct = meta.rated_stores ? ((compressed / meta.rated_stores) * 100).toFixed(1) : '79.2';

    $('thesis-copy').innerHTML = `
      Across <strong>${fmtNum(meta.total_90d_reviews)} newest 90-day Google reviews</strong>,
      <strong>${kpis.five_star_low_effort_share}% of 5★ reviews are blank (${fmtNum(kpis.five_star_blank_count)}) or ≤5 words (${fmtNum(kpis.five_star_short_count)})</strong>
      — compressing <strong>${compressedPct}% of all ${meta.rated_stores} rated stores into 4.8★–5.0★</strong>.
      That leaves just <strong>${kpis.r90_substantive_complaints} written 1–3★ complaints (${kpis.r90_substantive_share_of_all}% of reviews)</strong>
      carrying practically all actionable diagnostic signal across the network.
    `;

    $('banner-reply-rate').textContent = `${kpis.owner_reply_rate_low13_pct}%`;
    $('banner-reply-desc').innerHTML = `
      Owner reply rate on <strong>all ${kpis.owner_reply_low13_count}/${kpis.r90_low13_count} 1–3★ reviews</strong>
      (${kpis.owner_reply_low12_count}/${kpis.r90_low12_count} on 1–2★) and <strong>${kpis.owner_reply_rate_five_pct}% on 5★</strong>.
      The team already executes the hard response habit — the gap is a saturated rating instrument, not service effort.
    `;

    $('kpi-five-effort').textContent = `${kpis.five_star_low_effort_share}%`;
    $('kpi-five-effort-sub').textContent = `${fmtNum(kpis.five_star_blank_count)} blank + ${fmtNum(kpis.five_star_short_count)} ≤5-word (${kpis.five_star_low_effort_share_of_all}% of all ${fmtNum(meta.total_90d_reviews)} reviews)`;

    $('kpi-lifetime-median').textContent = `${kpis.lifetime_median_rating.toFixed(1)}★`;
    $('kpi-lifetime-sub').textContent = `${compressed}/${meta.rated_stores} stores (${compressedPct}%) sit in 4.8★–5.0★ · ${fmtNum(meta.total_lifetime_reviews)} lifetime rev`;

    $('kpi-reply-rate').textContent = `${kpis.owner_reply_rate_low12_pct}%`;
    $('kpi-reply-sub').textContent = `${kpis.owner_reply_low12_count}/${kpis.r90_low12_count} on 1–2★ · ${kpis.owner_reply_low13_count}/${kpis.r90_low13_count} on 1–3★ · ${kpis.owner_reply_rate_five_pct}% on 5★`;

    $('kpi-signal-base').textContent = `${kpis.r90_substantive_complaints} written`;
    $('kpi-signal-sub').textContent = `${kpis.r90_substantive_share_of_all}% of ${fmtNum(meta.total_90d_reviews)} reviews (${kpis.r90_tagged_complaints} tagged · ${kpis.r90_low12_count} total 1–2★)`;

    $('kpi-below-median').textContent = `${kpis.stores_below_median} / ${meta.rated_stores} (${kpis.stores_below_median_pct}%)`;
    const blr = DATA.cities.find((c) => c.city === 'Bengaluru');
    const del = DATA.cities.find((c) => c.city === 'New Delhi');
    if (blr && del) {
      $('kpi-below-median-sub').textContent = `Bengaluru ${blr.lifetime_median.toFixed(1)}★ (${blr.below_national_median_count}/${blr.store_count}) · New Delhi ${del.lifetime_median.toFixed(1)}★ (${del.below_national_median_count}/${del.store_count})`;
    }

    $('footer-snapshot').textContent = `Snapshot ${meta.snapshot_date} · Window ${meta.cutoff_date} → ${meta.snapshot_date}`;
  }

  function populateFilters() {
    const states = [...new Set(DATA.stores.map((s) => s.state))].sort();
    const stateSel = $('filter-state');
    for (const st of states) {
      const opt = document.createElement('option');
      opt.value = st;
      opt.textContent = st;
      stateSel.appendChild(opt);
    }

    const citySel = $('filter-city');
    for (const c of DATA.cities) {
      const opt = document.createElement('option');
      opt.value = c.city;
      opt.textContent = `${c.city} (${c.store_count})`;
      citySel.appendChild(opt);
    }

    for (const selId of ['filter-theme', 'falling-theme-filter', 'ev-theme']) {
      const sel = $(selId);
      for (const t of DATA.themes) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = `${t.label} (n=${t.count})`;
        sel.appendChild(opt);
      }
    }
  }

  function renderSignalPillStrip() {
    const strip = $('signal-pill-strip');
    const activeTheme = $('ev-theme').value;
    const allPill = `
      <button type="button" class="signal-filter-pill ${!activeTheme ? 'active' : ''}" data-pill-theme="">
        All Written Complaints <span class="pill-n">n=${DATA.kpis.r90_substantive_complaints}</span>
      </button>`;
    const themePills = DATA.themes
      .map(
        (t) => `
        <button type="button" class="signal-filter-pill ${activeTheme === t.id ? 'active' : ''}" data-pill-theme="${esc(t.id)}">
          ${esc(t.short_label)} <span class="pill-n">n=${t.count}</span>
        </button>`
      )
      .join('');
    strip.innerHTML = allPill + themePills;

    strip.querySelectorAll('[data-pill-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('ev-kind').value = 'substantive';
        $('ev-theme').value = btn.dataset.pillTheme;
        renderSignalPillStrip();
        renderEvidence();
      });
    });
  }

  function switchTab(tabId) {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabId}`);
    });
    if (tabId === 'cities' && charts.cities) {
      charts.cities.resize();
      charts.stars?.resize();
    }
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    for (const id of ['filter-search', 'filter-state', 'filter-city', 'filter-theme', 'filter-band']) {
      $(id).addEventListener(id === 'filter-search' ? 'input' : 'change', () => {
        currentPage = 1;
        applyStoreFilters();
      });
    }

    $('btn-reset-filters').addEventListener('click', () => {
      $('filter-search').value = '';
      $('filter-state').value = '';
      $('filter-city').value = '';
      $('filter-theme').value = '';
      $('filter-band').value = '';
      currentPage = 1;
      applyStoreFilters();
    });

    $('btn-export-csv').addEventListener('click', exportFilteredCsv);

    $('btn-prev-page').addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderStoreTable();
      }
    });

    $('btn-next-page').addEventListener('click', () => {
      const maxPage = Math.max(1, Math.ceil(filteredStores.length / PAGE_SIZE));
      if (currentPage < maxPage) {
        currentPage++;
        renderStoreTable();
      }
    });

    document.querySelectorAll('#stores-table th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (currentSort.key === key) {
          currentSort.dir = currentSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          currentSort = { key, dir: key === 'name' || key === 'top_theme' ? 'asc' : 'desc' };
        }
        document.querySelectorAll('#stores-table th.sortable').forEach((el) => {
          el.classList.remove('sorted-asc', 'sorted-desc');
        });
        th.classList.add(currentSort.dir === 'asc' ? 'sorted-asc' : 'sorted-desc');
        currentPage = 1;
        applyStoreFilters();
      });
    });

    for (const id of ['falling-scope', 'falling-theme-filter', 'falling-search']) {
      $(id).addEventListener(id === 'falling-search' ? 'input' : 'change', renderFalling);
    }

    $('city-min2').addEventListener('change', renderCities);
    $('city-search').addEventListener('input', renderCities);

    for (const id of ['ev-kind', 'ev-theme', 'ev-star', 'ev-search']) {
      $(id).addEventListener(id === 'ev-search' ? 'input' : 'change', () => {
        if (id === 'ev-theme') renderSignalPillStrip();
        renderEvidence();
      });
    }

    $('modal-close').addEventListener('click', closeModal);
    $('store-modal').addEventListener('click', (e) => {
      if (e.target === $('store-modal')) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });
  }

  function renderCharts() {
    // 1. Signal vs. Noise Anatomy Chart (n = 1,553)
    const anatomy = DATA.signal_anatomy || [];
    const colorByBucket = {
      noise: '#f59e0b',
      praise: '#00a7aa',
      neutral: '#94a3b8',
      signal: '#dc2626',
    };
    charts.anatomy = new Chart($('chart-anatomy'), {
      type: 'bar',
      data: {
        labels: anatomy.map((a) => `${a.label} (n=${a.count})`),
        datasets: [
          {
            label: '90-Day Reviews',
            data: anatomy.map((a) => a.count),
            backgroundColor: anatomy.map((a) => colorByBucket[a.bucket] || '#94a3b8'),
            borderRadius: 6,
            barThickness: 22,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          const row = anatomy[elements[0].index];
          if (row && (row.id === 'low13_written_complaint' || row.id === 'low13_blank_neutral')) {
            $('ev-kind').value = row.id === 'low13_written_complaint' ? 'substantive' : 'all';
            $('ev-theme').value = '';
            renderSignalPillStrip();
            renderEvidence();
            switchTab('evidence');
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const a = anatomy[ctx.dataIndex];
                return `n = ${fmtNum(a.count)} reviews (${a.share_of_all}% of all ${fmtNum(DATA.meta.total_90d_reviews)} 90-day reviews)`;
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            ticks: { color: '#607780' },
            grid: { color: '#eef3f5' },
          },
          y: {
            ticks: { color: '#0d2129', font: { weight: '600', size: 11.5 } },
            grid: { display: false },
          },
        },
      },
    });

    // 2. Rating Compression Across All 226 Rated Stores
    const buckets = DATA.rating_buckets || [];
    charts.compression = new Chart($('chart-compression'), {
      type: 'bar',
      data: {
        labels: buckets.map((b) => `${b.label} (n=${b.count})`),
        datasets: [
          {
            label: 'Stores',
            data: buckets.map((b) => b.count),
            backgroundColor: ['#059669', '#00a7aa', '#0ea5e9', '#f59e0b', '#dc2626'],
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const b = buckets[ctx.dataIndex];
                const pct = ((b.count / DATA.meta.rated_stores) * 100).toFixed(1);
                return `${b.count} stores (${pct}% of ${DATA.meta.rated_stores} rated HealthKart stores)`;
              },
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            title: { display: true, text: 'Number of Stores', color: '#607780', font: { size: 11 } },
            ticks: { color: '#607780' },
            grid: { color: '#eef3f5' },
          },
          x: {
            ticks: { color: '#0d2129', font: { weight: '600', size: 11.5 } },
            grid: { display: false },
          },
        },
      },
    });

    // 3. Top 15 Cities Below-Median Chart
    const top15 = DATA.cities.slice(0, 15);
    charts.cities = new Chart($('chart-cities'), {
      type: 'bar',
      data: {
        labels: top15.map((c) => `${c.city} (n=${c.store_count})`),
        datasets: [
          {
            label: '% of Stores Below 4.9★ Median',
            data: top15.map((c) => c.below_national_median_pct),
            backgroundColor: top15.map((c) =>
              c.below_national_median_pct >= 60 ? '#dc2626' : c.below_national_median_pct >= 40 ? '#f59e0b' : '#00a7aa'
            ),
            borderRadius: 5,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const c = top15[ctx.dataIndex];
                return `${c.below_national_median_count}/${c.store_count} stores <4.9★ (${c.below_national_median_pct}%) · City median: ${c.lifetime_median}★`;
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            max: 100,
            ticks: { callback: (v) => `${v}%`, color: '#607780' },
            grid: { color: '#eef3f5' },
          },
          y: {
            ticks: { color: '#0d2129', font: { size: 11.5, weight: '600' } },
            grid: { display: false },
          },
        },
      },
    });

    // 4. 90-Day Star Distribution Chart
    const dist = DATA.kpis.star_distribution_90d;
    charts.stars = new Chart($('chart-stars'), {
      type: 'bar',
      data: {
        labels: dist.map((d) => `${d.stars}★ (n=${d.count})`),
        datasets: [
          {
            label: '90-Day Reviews',
            data: dist.map((d) => d.count),
            backgroundColor: ['#dc2626', '#f97316', '#eab308', '#38bdf8', '#10b981'],
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
        },
        scales: {
          y: { beginAtZero: true, grid: { color: '#eef3f5' }, ticks: { color: '#607780' } },
          x: { grid: { display: false }, ticks: { color: '#0d2129', font: { weight: '700' } } },
        },
      },
    });

    const k = DATA.kpis;
    $('anatomy-callout').innerHTML = `
      <div class="anatomy-stat">
        <strong class="mono text-strong">${k.owner_reply_rate_low13_pct}%</strong>
        Owner reply rate on 1–3★ (${k.owner_reply_low13_count}/${k.r90_low13_count} replied — CX strength)
      </div>
      <div class="anatomy-stat">
        <strong class="mono text-warn">${k.five_star_low_effort_share}%</strong>
        5★ are blank (${k.five_star_blank_count}) or ≤5 words (${k.five_star_short_count})
      </div>
      <div class="anatomy-stat">
        <strong class="mono">${k.owner_reply_rate_five_pct}%</strong>
        Owner reply rate even on 5★ reviews
      </div>
    `;
  }

  function applyStoreFilters() {
    const q = $('filter-search').value.trim().toLowerCase();
    const state = $('filter-state').value;
    const city = $('filter-city').value;
    const theme = $('filter-theme').value;
    const band = $('filter-band').value;

    filteredStores = DATA.stores.filter((s) => {
      if (state && s.state !== state) return false;
      if (city && s.city !== city) return false;
      if (theme && !(s.theme_counts && s.theme_counts[theme] > 0)) return false;
      if (band === 'below_median' && !s.below_national_median) return false;
      else if (band === 'has_low12' && s.r90_low12_count < 1) return false;
      else if (band === 'apify_scraped' && !s.apify_scraped) return false;
      else if (['critical', 'watch', 'healthy', 'strong'].includes(band) && s.band !== band) return false;

      if (q) {
        const hay = `${s.name} ${s.city} ${s.state} ${s.locality} ${s.pincode} ${s.code} ${s.top_theme}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const { key, dir } = currentSort;
    const mult = dir === 'asc' ? 1 : -1;
    filteredStores.sort((a, b) => {
      let va = a[key];
      let vb = b[key];
      if (typeof va === 'string' || typeof vb === 'string') {
        return String(va || '').localeCompare(String(vb || '')) * mult;
      }
      const na = va == null ? (dir === 'asc' ? 999999 : -999999) : Number(va);
      const nb = vb == null ? (dir === 'asc' ? 999999 : -999999) : Number(vb);
      if (na !== nb) return (na - nb) * mult;
      return (b.review_count || 0) - (a.review_count || 0);
    });

    renderStoreTable();
  }

  function renderStoreTable() {
    const total = filteredStores.length;
    const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    currentPage = Math.min(currentPage, maxPage);
    const start = (currentPage - 1) * PAGE_SIZE;
    const slice = filteredStores.slice(start, start + PAGE_SIZE);

    const tbody = $('stores-tbody');
    if (!slice.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:28px;color:#607780;">No stores match the active filters.</td></tr>`;
    } else {
      tbody.innerHTML = slice
        .map((s) => {
          const hasQuotes = s.quotes_13 && s.quotes_13.length > 0;
          const statusTag = !s.apify_scraped
            ? `<span class="theme-pill theme-pill-muted">Unscraped (4.9–5.0★)</span>`
            : s.top_theme_id
            ? `<span class="theme-pill">${esc(s.top_theme)}</span>`
            : `<span class="theme-pill theme-pill-muted">${esc(s.top_theme)}</span>`;

          return `
            <tr class="${hasQuotes ? 'clickable-row' : ''}" data-store="${esc(s.code)}">
              <td>
                <div class="store-name">${esc(s.name)}</div>
                <div class="store-meta">
                  <span>${esc(s.city)}, ${esc(s.state)}</span>
                  ${s.maps_url ? `· <a class="store-link" href="${esc(s.maps_url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Maps ↗</a>` : ''}
                  ${hasQuotes ? `· <button class="quote-hint-btn" type="button" data-open-store="${esc(s.code)}">${s.quotes_13.length} quote${s.quotes_13.length > 1 ? 's' : ''}</button>` : ''}
                </div>
              </td>
              <td class="num">${bandPill(s.health_score, s.band)}</td>
              <td class="num mono">${fmtRating(s.rating)}</td>
              <td class="num mono">${s.apify_scraped ? fmtRating(s.r90_mean) : '<span class="delta-flat">n/a</span>'}</td>
              <td class="num mono">${s.apify_scraped ? fmtDelta(s.delta_90d) : '<span class="delta-flat">n/a</span>'}</td>
              <td class="num mono">${s.r90_low12_count > 0 ? `<span class="delta-neg">${s.r90_low12_count}</span> <span class="delta-flat">(${s.low_star_share}%)</span>` : s.apify_scraped ? '0' : '—'}</td>
              <td>${statusTag}</td>
              <td class="num mono">${s.apify_scraped ? fmtNum(s.r90_count) : '—'}</td>
              <td class="num mono">${fmtNum(s.review_count)}</td>
            </tr>`;
        })
        .join('');

      tbody.querySelectorAll('tr.clickable-row').forEach((tr) => {
        tr.addEventListener('click', () => openStoreModal(tr.dataset.store));
      });
      tbody.querySelectorAll('[data-open-store]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openStoreModal(btn.dataset.openStore);
        });
      });
    }

    $('pagination-info').textContent = total
      ? `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, total)} of ${fmtNum(total)} stores`
      : 'Showing 0 stores';
    $('page-indicator').textContent = `${currentPage} / ${maxPage}`;
    $('btn-prev-page').disabled = currentPage <= 1;
    $('btn-next-page').disabled = currentPage >= maxPage;
  }

  function renderFalling() {
    const scope = $('falling-scope').value;
    const theme = $('falling-theme-filter').value;
    const q = $('falling-search').value.trim().toLowerCase();

    const list = DATA.falling_fastest.filter((s) => {
      if (scope === 'min5' && s.r90_count < 5) return false;
      if (scope === 'with_quotes' && (!s.quotes || !s.quotes.length)) return false;
      if (scope === 'multi_hit' && s.r90_low12_count < 2) return false;
      if (theme) {
        const fullStore = DATA.stores.find((x) => x.code === s.code);
        if (!(fullStore?.theme_counts && fullStore.theme_counts[theme] > 0)) return false;
      }
      if (q && !`${s.name} ${s.city} ${s.state} ${s.top_theme}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const grid = $('falling-grid');
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state">No stores match the selected watchlist filter.</div>`;
      return;
    }

    grid.innerHTML = list
      .map(
        (s, idx) => `
      <article class="falling-card">
        <div class="falling-head">
          <div class="falling-title-wrap">
            <span class="falling-rank">#${idx + 1}</span>
            <div>
              <h3 class="falling-title">${esc(s.name)}</h3>
              <div class="falling-loc">
                ${esc(s.city)}, ${esc(s.state)} · ${fmtNum(s.review_count)} lifetime reviews
                ${s.maps_url ? `· <a class="store-link" href="${esc(s.maps_url)}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a>` : ''}
              </div>
            </div>
          </div>
          ${bandPill(s.health_score, s.band)}
        </div>

        <div class="falling-metrics mono">
          <span>Lifetime: <strong>${fmtRating(s.rating)}</strong></span>
          <span>→ 90d: <strong>${fmtRating(s.r90_mean)}</strong> (${fmtDelta(s.delta_90d)})</span>
          <span>1–2★: <strong class="delta-neg">n=${s.r90_low12_count}</strong> / ${s.r90_count} rev</span>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:var(--text-subtle);font-weight:600;">Signal Tag:</span>
          <span class="theme-pill">${esc(s.top_theme)}</span>
        </div>

        <div class="quotes-list">
          ${
            s.quotes && s.quotes.length
              ? s.quotes
                  .map(
                    (qt) => `
                <div class="quote-box quote-box-low">
                  <div class="quote-meta">
                    <span class="mono" style="color:var(--critical);font-weight:700;">${starsText(qt.rating)} (${qt.rating}★) · ${esc(qt.date || '')}</span>
                    <span>
                      ${qt.themes.map((t) => `<span class="theme-pill">${esc(t)}</span>`).join(' ')}
                      ${qt.has_owner_reply ? `<span class="chip chip-strong" style="font-size:10px;padding:1px 6px;">Owner replied</span>` : ''}
                    </span>
                  </div>
                  <p class="quote-text">“${esc(qt.text)}”</p>
                </div>`
                  )
                  .join('')
              : `<div class="quote-box"><p class="quote-text" style="color:var(--text-subtle);">Rating-only / non-written 1–3★ review(s) in the last 90 days (no customer text posted).</p></div>`
          }
        </div>
      </article>`
      )
      .join('');
  }

  function renderCities() {
    const min2 = $('city-min2').checked;
    const q = $('city-search').value.trim().toLowerCase();

    const list = DATA.cities.filter((c) => {
      if (min2 && c.store_count < 2) return false;
      if (q && !`${c.city} ${c.state} ${c.top_theme}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const tbody = $('cities-tbody');
    tbody.innerHTML = list
      .map((c) => {
        const tot = Math.max(1, c.store_count);
        const wC = (c.bands.critical / tot) * 100;
        const wW = (c.bands.watch / tot) * 100;
        const wH = (c.bands.healthy / tot) * 100;
        const wS = (c.bands.strong / tot) * 100;
        const medClass = c.lifetime_median < 4.8 ? 'delta-neg' : c.lifetime_median < 4.9 ? 'text-warn' : 'delta-pos';
        return `
          <tr class="clickable-row" data-city="${esc(c.city)}">
            <td><strong>${esc(c.city)}</strong></td>
            <td>${esc(c.state)}</td>
            <td class="num mono">${c.store_count}</td>
            <td class="num mono"><span class="${medClass}">${c.lifetime_median != null ? c.lifetime_median.toFixed(2).replace(/\.00$/, '.0') + '★' : '—'}</span></td>
            <td class="num mono">${c.below_national_median_count}/${c.store_count} (${c.below_national_median_pct}%)</td>
            <td class="num mono">${fmtNum(c.r90_reviews)}</td>
            <td class="num mono">${c.r90_low12_count > 0 ? `<span class="delta-neg">${c.r90_low12_count}</span>` : '0'}</td>
            <td>${c.top_theme !== 'None' ? `<span class="theme-pill">${esc(c.top_theme)}</span>` : '<span class="delta-flat">—</span>'}</td>
            <td>
              <div class="dist-bar" title="Critical ${c.bands.critical} · Watch ${c.bands.watch} · Healthy ${c.bands.healthy} · Strong ${c.bands.strong}">
                <div class="dist-seg-critical" style="width:${wC}%"></div>
                <div class="dist-seg-watch" style="width:${wW}%"></div>
                <div class="dist-seg-healthy" style="width:${wH}%"></div>
                <div class="dist-seg-strong" style="width:${wS}%"></div>
              </div>
              <div class="dist-labels mono">
                <span>C:${c.bands.critical} W:${c.bands.watch}</span>
                <span>H:${c.bands.healthy} S:${c.bands.strong}</span>
              </div>
            </td>
          </tr>`;
      })
      .join('');

    tbody.querySelectorAll('tr[data-city]').forEach((tr) => {
      tr.addEventListener('click', () => {
        $('filter-state').value = '';
        $('filter-city').value = tr.dataset.city;
        $('filter-theme').value = '';
        $('filter-band').value = '';
        $('filter-search').value = '';
        currentPage = 1;
        applyStoreFilters();
        switchTab('stores');
        $('stores-table').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderEvidence() {
    const kind = $('ev-kind').value;
    const theme = $('ev-theme').value;
    const star = $('ev-star').value;
    const q = $('ev-search').value.trim().toLowerCase();

    const items = DATA.evidence_feed.filter((r) => {
      if (kind === 'substantive' && !r.is_substantive_complaint) return false;
      if (kind === 'all_written' && !r.has_text) return false;
      if (theme && !r.theme_ids.includes(theme)) return false;
      if (star && String(r.rating) !== star) return false;
      if (q && !`${r.text} ${r.store_name} ${r.city} ${r.state} ${r.themes.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const listEl = $('evidence-list');
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state">No 90-day 1–3★ reviews match the current filter.</div>`;
      return;
    }

    listEl.innerHTML = items
      .map(
        (r) => `
      <article class="evidence-card ${r.is_substantive_complaint ? '' : 'evidence-card-neutral'}">
        <div class="evidence-top">
          <div>
            <div class="store-name">${esc(r.store_name)}</div>
            <div class="store-meta">
              <span>${esc(r.city)}, ${esc(r.state)}</span>
              · <span>Lifetime ${fmtRating(r.store_lifetime_rating)}</span>
              ${r.maps_url ? `· <a class="store-link" href="${esc(r.maps_url)}" target="_blank" rel="noopener noreferrer">Maps ↗</a>` : ''}
            </div>
          </div>
          <span class="mono" style="font-size:12px;font-weight:700;color:${r.rating <= 2 ? 'var(--critical)' : 'var(--watch)'};white-space:nowrap;">
            ${starsText(r.rating)} (${r.rating}★)
          </span>
        </div>
        <p class="quote-text">
          ${r.has_text ? `“${esc(r.text)}”` : '<em style="color:var(--text-subtle);">(Rating-only review — no text entered by customer)</em>'}
        </p>
        <div class="evidence-themes">
          <span class="mono" style="font-size:11px;color:var(--text-subtle);margin-right:4px;">${esc(r.date || '')}</span>
          ${
            r.themes.length
              ? r.themes.map((t) => `<span class="theme-pill">${esc(t)}</span>`).join('')
              : `<span class="theme-pill theme-pill-muted">${r.is_substantive_complaint ? 'Unclassified / Non-ops' : r.has_text ? 'Positive / Neutral Text' : 'No Text'}</span>`
          }
          ${r.has_owner_reply ? `<span class="chip chip-strong" style="font-size:10.5px;">Owner replied ✓</span>` : ''}
        </div>
      </article>`
      )
      .join('');
  }

  function renderMethodology() {
    const { meta, kpis } = DATA;
    $('method-sampled-list').innerHTML = `
      <li><strong>Active India Store Catalog:</strong> <strong>${fmtNum(meta.total_active_stores)}</strong> operational stores across <strong>${meta.cities_count} cities</strong> and <strong>${meta.states_count} states</strong> (${fmtNum(meta.rated_stores)} rated, ${fmtNum(meta.total_lifetime_reviews)} total Google reviews).</li>
      <li><strong>National Lifetime Median / Mean:</strong> <strong>${kpis.lifetime_median_rating.toFixed(1)}★</strong> median / <strong>${kpis.lifetime_mean_rating.toFixed(2)}★</strong> mean; <strong>${kpis.stores_below_median}</strong> stores (${kpis.stores_below_median_pct}%) sit below 4.9★.</li>
      <li><strong>5★ Noise Floor (90d):</strong> <strong>${kpis.five_star_low_effort_share}%</strong> (${fmtNum(kpis.five_star_blank_count)} blank + ${fmtNum(kpis.five_star_short_count)} ≤5 words out of ${fmtNum(kpis.five_star_count)} 5★ reviews).</li>
      <li><strong>Owner Reply Strength:</strong> <strong>${kpis.owner_reply_rate_low12_pct}%</strong> on 1–2★ (${kpis.owner_reply_low12_count}/${kpis.r90_low12_count}), <strong>${kpis.owner_reply_rate_low13_pct}%</strong> on 1–3★ (${kpis.owner_reply_low13_count}/${kpis.r90_low13_count}), <strong>${kpis.owner_reply_rate_five_pct}%</strong> on 5★.</li>
      <li><strong>Complaint Corpus Reconciliation:</strong> <strong>${kpis.r90_low13_count}</strong> total 1–3★ reviews = <strong>${kpis.r90_substantive_complaints}</strong> substantive written complaints (<strong>${kpis.r90_tagged_complaints}</strong> tagged = <strong>${kpis.r90_theme_coverage_pct}%</strong>) + <strong>${kpis.r90_written_low13_count - kpis.r90_substantive_complaints}</strong> positive/neutral short texts + <strong>${kpis.r90_low13_count - kpis.r90_written_low13_count}</strong> blank rating-only reviews.</li>
    `;

    $('method-themes-list').innerHTML = DATA.themes
      .map(
        (t) => `<li><strong>${esc(t.label)} (n=${t.count} of 25 written complaints):</strong> ${esc(t.description)}</li>`
      )
      .join('');
  }

  function openStoreModal(storeCode) {
    const s = DATA.stores.find((x) => x.code === storeCode);
    if (!s) return;
    $('modal-title').textContent = s.name;
    $('modal-subtitle').innerHTML = `${esc(s.city)}, ${esc(s.state)} · Lifetime ${fmtRating(s.rating)} (${fmtNum(s.review_count)} rev) → 90d ${fmtRating(s.r90_mean)} (${fmtNum(s.r90_count)} rev) ${s.maps_url ? `· <a class="store-link" href="${esc(s.maps_url)}" target="_blank" rel="noopener noreferrer">Open Google Maps ↗</a>` : ''}`;
    $('modal-body').innerHTML = s.quotes_13 && s.quotes_13.length
      ? s.quotes_13
          .map(
            (q) => `
          <div class="quote-box quote-box-low">
            <div class="quote-meta">
              <span class="mono" style="color:var(--critical);font-weight:700;">${starsText(q.rating)} (${q.rating}★) · ${esc(q.date || '')}</span>
              <span>
                ${q.themes.map((t) => `<span class="theme-pill">${esc(t)}</span>`).join(' ')}
                ${q.has_owner_reply ? `<span class="chip chip-strong" style="font-size:10px;padding:1px 6px;">Owner replied ✓</span>` : ''}
              </span>
            </div>
            <p class="quote-text">“${esc(q.text)}”</p>
          </div>`
          )
          .join('')
      : `<p class="card-sub">No written 1–3★ reviews in the last 90 days.</p>`;
    $('store-modal').hidden = false;
  }

  function closeModal() {
    $('store-modal').hidden = true;
  }

  function exportFilteredCsv() {
    const headers = [
      'Store Code', 'Store Name', 'City', 'State', 'Health Score', 'Band',
      'Lifetime Rating', 'Lifetime Reviews', 'Apify 90d Scraped',
      '90d Mean Rating', '90d Delta', '90d Reviews', '90d 1-2 Star Count',
      '90d 1-2 Star Share %', '90d Signal Tag', 'Google Maps URL',
    ];
    const rows = filteredStores.map((s) => [
      s.code, s.name, s.city, s.state, s.health_score, s.band,
      s.rating ?? '', s.review_count, s.apify_scraped ? 'Yes' : 'No',
      s.r90_mean ?? '', s.delta_90d ?? '', s.r90_count, s.r90_low12_count,
      s.low_star_share, s.top_theme, s.maps_url || '',
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `healthkart-store-rating-audit-${DATA.meta.snapshot_date}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
