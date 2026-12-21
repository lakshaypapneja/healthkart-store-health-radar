(() => {
  'use strict';

  const PAGE_SIZE = 30;
  let DATA = null;
  let currentSort = { key: 'r90_five_thin_pct', dir: 'desc' };
  let currentPage = 1;
  let activeTagFilter = '';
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

  function starsText(n) {
    return '★'.repeat(Math.max(0, Math.min(5, n))) + '☆'.repeat(Math.max(0, 5 - n));
  }

  // Inline bar value labels plugin so exact n is visible directly on every bar without hovering
  const barValueLabelsPlugin = {
    id: 'barValueLabels',
    afterDatasetsDraw(chart, _args, pluginOptions) {
      if (!pluginOptions || !pluginOptions.formatter) return;
      const { ctx } = chart;
      const isHorizontal = chart.options.indexAxis === 'y';
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data) return;

      ctx.save();
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#0d2129';
      ctx.textBaseline = isHorizontal ? 'middle' : 'bottom';
      ctx.textAlign = isHorizontal ? 'left' : 'center';

      meta.data.forEach((bar, i) => {
        const label = pluginOptions.formatter(i);
        if (!label) return;
        if (isHorizontal) {
          ctx.fillText(label, bar.x + 6, bar.y);
        } else {
          ctx.fillText(label, bar.x, bar.y - 5);
        }
      });
      ctx.restore();
    },
  };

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
      renderThin5Leaderboard();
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
    const { meta, kpis } = DATA;
    $('sub-store-count').textContent = fmtNum(meta.total_active_stores);
    $('sub-90d-stores').textContent = fmtNum(meta.apify_stores_with_90d_reviews);
    $('sub-city-count').textContent = fmtNum(meta.cities_count);
    $('pull-date').textContent = meta.snapshot_date;
    $('meta-stores').textContent = `${fmtNum(meta.total_active_stores)} (${meta.cities_count} cities)`;
    $('meta-reviews').textContent = `${fmtNum(meta.total_90d_reviews)} (${meta.apify_stores_with_90d_reviews} stores)`;

    $('count-stores').textContent = `${meta.total_active_stores} / ${meta.apify_stores_with_90d_reviews}`;
    $('count-thin5').textContent = fmtNum(DATA.thin5_leaderboard.length);
    $('count-cities').textContent = fmtNum(meta.cities_count);
    $('count-evidence').textContent = `${kpis.r90_substantive_complaints} of ${kpis.r90_written_low13_count}`;

    $('thesis-copy').innerHTML = `
      HealthKart replies to <strong>all ${kpis.owner_reply_low13_count} of ${kpis.r90_low13_count} 1–3★ reviews</strong>
      (${kpis.owner_reply_low12_count}/${kpis.r90_low12_count} on 1–2★) and <strong>${kpis.owner_reply_rate_five_pct}% of 5★ reviews</strong> —
      rare execution discipline in Indian retail. Yet across <strong>${fmtNum(meta.total_90d_reviews)} newest 90-day Google reviews (${meta.apify_stores_with_90d_reviews} stores with 90-day activity)</strong>,
      <strong>${kpis.five_star_thin_share}% of 5★ reviews are thin or signal-free</strong> (${fmtNum(kpis.five_star_blank_count)} blank + ${fmtNum(kpis.five_star_short_count)} ≤5 words),
      pinning <strong>${kpis.ceiling_48_50_pct}% of stores (${kpis.ceiling_48_50_count}/${meta.rated_stores}) between 4.8★ and 5.0★</strong>.
      Because the rating cannot discriminate, <strong>${kpis.r90_substantive_complaints} substantive complaints (of ${kpis.r90_written_low13_count} written 1–3★ reviews) across ${meta.apify_stores_with_90d_reviews} stores are the only diagnostic in the data</strong> — not 1.6% noise to dismiss, but the exact blind spot a structured post-visit prompt fixes.
    `;

    $('banner-reply-rate').textContent = `${kpis.owner_reply_rate_low13_pct}%`;
    $('banner-reply-desc').innerHTML = `
      Owner reply rate on <strong>${kpis.owner_reply_low13_count}/${kpis.r90_low13_count} 1–3★ reviews</strong>
      (${kpis.owner_reply_low12_count}/${kpis.r90_low12_count} on 1–2★) and <strong>${kpis.owner_reply_rate_five_pct}% on 5★</strong>.
      The team already does the hard part — giving them a rating instrument that separates stores is the unlock.
    `;

    $('kpi-reply-rate').textContent = `${kpis.owner_reply_rate_low13_pct}%`;
    $('kpi-reply-sub').textContent = `${kpis.owner_reply_low13_count}/${kpis.r90_low13_count} on 1–3★ · ${kpis.owner_reply_low12_count}/${kpis.r90_low12_count} on 1–2★ · ${kpis.owner_reply_rate_five_pct}% on 5★`;

    $('kpi-five-thin').textContent = `${kpis.five_star_thin_share}%`;
    $('kpi-five-thin-sub').textContent = `${fmtNum(kpis.five_star_blank_count)} blank + ${fmtNum(kpis.five_star_short_count)} ≤5-word (${kpis.five_star_thin_share_of_all}% of all ${fmtNum(meta.total_90d_reviews)} reviews)`;

    $('kpi-ceiling').textContent = `${kpis.ceiling_48_50_pct}%`;
    $('kpi-ceiling-sub').textContent = `${kpis.ceiling_48_50_count}/${meta.rated_stores} stores pinned in 4.8★–5.0★ (${kpis.lifetime_median_rating.toFixed(1)}★ median · ${fmtNum(meta.total_lifetime_reviews)} rev)`;

    $('kpi-high-thin').textContent = `${kpis.high_vol_stores_ge75_thin} / ${kpis.high_vol_stores_count}`;
    $('kpi-high-thin-sub').textContent = `High-volume stores (≥15 5★ in 90d) at ≥75% blank or ≤5-word 5★`;

    $('kpi-signal-base').textContent = `${kpis.r90_substantive_complaints} of ${kpis.r90_written_low13_count}`;
    $('kpi-signal-sub').textContent = `Substantive written 1–3★ across ${meta.apify_stores_with_90d_reviews} stores — only diagnostic in the data`;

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
  }

  function renderSignalPillStrip() {
    const strip = $('signal-pill-strip');
    const allPill = `
      <button type="button" class="signal-filter-pill ${!activeTagFilter ? 'active' : ''}" data-pill-tag="">
        Substantive Written Complaints <span class="pill-n">${DATA.kpis.r90_substantive_complaints} of ${DATA.kpis.r90_written_low13_count}</span>
      </button>`;
    const tagPills = DATA.qualitative_tags_small_n
      .map(
        (t) => `
        <button type="button" class="signal-filter-pill ${activeTagFilter === t.id ? 'active' : ''}" data-pill-tag="${esc(t.id)}">
          ${esc(t.short_label)} <span class="pill-n">n=${t.n}</span>
        </button>`
      )
      .join('');
    strip.innerHTML = allPill + tagPills;

    strip.querySelectorAll('[data-pill-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('ev-kind').value = 'substantive';
        activeTagFilter = btn.dataset.pillTag;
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

    for (const id of ['filter-search', 'filter-state', 'filter-city', 'filter-scope']) {
      $(id).addEventListener(id === 'filter-search' ? 'input' : 'change', () => {
        currentPage = 1;
        applyStoreFilters();
      });
    }

    $('btn-reset-filters').addEventListener('click', () => {
      $('filter-search').value = '';
      $('filter-state').value = '';
      $('filter-city').value = '';
      $('filter-scope').value = '';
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
          currentSort = { key, dir: key === 'name' ? 'asc' : 'desc' };
        }
        document.querySelectorAll('#stores-table th.sortable').forEach((el) => {
          el.classList.remove('sorted-asc', 'sorted-desc');
        });
        th.classList.add(currentSort.dir === 'asc' ? 'sorted-asc' : 'sorted-desc');
        currentPage = 1;
        applyStoreFilters();
      });
    });

    $('thin5-ge75').addEventListener('change', renderThin5Leaderboard);
    $('thin5-search').addEventListener('input', renderThin5Leaderboard);

    $('city-min2').addEventListener('change', renderCities);
    $('city-search').addEventListener('input', renderCities);

    for (const id of ['ev-kind', 'ev-star', 'ev-search']) {
      $(id).addEventListener(id === 'ev-search' ? 'input' : 'change', renderEvidence);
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
    Chart.register(barValueLabelsPlugin);

    // 1. Signal vs. Thin 5★ Anatomy Chart (n = 1,553)
    const anatomy = DATA.signal_anatomy || [];
    const colorByBucket = {
      thin: '#f59e0b',
      praise: '#00a7aa',
      neutral: '#94a3b8',
      signal: '#dc2626',
    };
    const maxAnatomy = Math.max(...anatomy.map((a) => a.count), 100);
    charts.anatomy = new Chart($('chart-anatomy'), {
      type: 'bar',
      data: {
        labels: anatomy.map((a) => a.label),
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
        layout: { padding: { right: 94 } },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          const row = anatomy[elements[0].index];
          if (row && (row.id === 'low13_written_complaint' || row.id === 'low13_blank_neutral')) {
            $('ev-kind').value = row.id === 'low13_written_complaint' ? 'substantive' : 'all';
            activeTagFilter = '';
            renderSignalPillStrip();
            renderEvidence();
            switchTab('evidence');
          }
        },
        plugins: {
          legend: { display: false },
          barValueLabels: {
            formatter: (i) => `n=${anatomy[i].count} (${anatomy[i].share_of_all}%)`,
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const a = anatomy[ctx.dataIndex];
                return `n = ${fmtNum(a.count)} reviews (${a.share_of_all}% of all ${fmtNum(DATA.meta.total_90d_reviews)} 90d reviews)`;
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            suggestedMax: Math.ceil(maxAnatomy * 1.15),
            ticks: { color: '#607780' },
            grid: { color: '#eef3f5' },
          },
          y: {
            ticks: { color: '#0d2129', font: { weight: '600', size: 11 } },
            grid: { display: false },
          },
        },
      },
    });

    // 2. Rating Ceiling Compression Across All 226 Rated Stores
    const buckets = DATA.rating_buckets || [];
    const maxBucket = Math.max(...buckets.map((b) => b.count), 20);
    charts.compression = new Chart($('chart-compression'), {
      type: 'bar',
      data: {
        labels: buckets.map((b) => b.label),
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
        layout: { padding: { top: 20 } },
        plugins: {
          legend: { display: false },
          barValueLabels: {
            formatter: (i) => `n=${buckets[i].count}`,
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const b = buckets[ctx.dataIndex];
                const pct = ((b.count / DATA.meta.rated_stores) * 100).toFixed(1);
                return `n = ${b.count} stores (${pct}% of ${DATA.meta.rated_stores} rated HealthKart stores)`;
              },
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            suggestedMax: Math.ceil(maxBucket * 1.18),
            title: { display: true, text: 'Stores (n)', color: '#607780', font: { size: 11 } },
            ticks: { color: '#607780' },
            grid: { color: '#eef3f5' },
          },
          x: {
            ticks: { color: '#0d2129', font: { weight: '700', size: 12 } },
            grid: { display: false },
          },
        },
      },
    });

    // 3. Major Markets (5+ Stores) — Ranked by Store Count, showing ≤4.8★ share (half of that cut sits at exact 4.8★)
    const majorCities = DATA.cities
      .filter((c) => c.store_count >= 5)
      .sort((a, b) => b.store_count - a.store_count || b.below_national_median_pct - a.below_national_median_pct);
    charts.cities = new Chart($('chart-cities'), {
      type: 'bar',
      data: {
        labels: majorCities.map((c) => `${c.city} (n=${c.store_count})`),
        datasets: [
          {
            label: '% of Stores at 4.8★ or Below',
            data: majorCities.map((c) => c.below_national_median_pct),
            backgroundColor: majorCities.map((c) =>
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
        layout: { padding: { right: 90 } },
        plugins: {
          legend: { display: false },
          barValueLabels: {
            formatter: (i) => {
              const c = majorCities[i];
              const ratedCount = DATA.stores.filter((s) => s.city === c.city && s.rating != null).length;
              return `${c.below_national_median_count}/${ratedCount} (${Math.round(c.below_national_median_pct)}%)`;
            },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const c = majorCities[ctx.dataIndex];
                const ratedCount = DATA.stores.filter((s) => s.city === c.city && s.rating != null).length;
                const at48 = DATA.stores.filter((s) => s.city === c.city && s.rating === 4.8).length;
                return `${c.below_national_median_count}/${ratedCount} rated stores ≤4.8★ (${c.below_national_median_pct}%, incl. ${at48} at exact 4.8★) · Median: ${c.lifetime_median}★`;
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
    const maxStar = Math.max(...dist.map((d) => d.count), 100);
    charts.stars = new Chart($('chart-stars'), {
      type: 'bar',
      data: {
        labels: dist.map((d) => `${d.stars}★`),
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
        layout: { padding: { top: 20 } },
        plugins: {
          legend: { display: false },
          barValueLabels: {
            formatter: (i) => `n=${dist[i].count}`,
          },
        },
        scales: {
          y: { beginAtZero: true, suggestedMax: Math.ceil(maxStar * 1.15), grid: { color: '#eef3f5' }, ticks: { color: '#607780' } },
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
        <strong class="mono text-warn">${k.five_star_thin_share}%</strong>
        Thin 5★ (${k.five_star_blank_count} blank + ${k.five_star_short_count} ≤5 words)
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
    const scope = $('filter-scope').value;

    filteredStores = DATA.stores.filter((s) => {
      if (state && s.state !== state) return false;
      if (city && s.city !== city) return false;
      if (scope === 'has_90d' && !(s.apify_scraped && s.r90_count > 0)) return false;
      if (scope === 'high_thin' && !(s.r90_five_count >= 15 && (s.r90_five_thin_pct ?? 0) >= 75)) return false;
      if (scope === 'below_median' && !s.below_national_median) return false;
      if (scope === 'le_47' && !(s.rating != null && s.rating <= 4.7)) return false;
      if (scope === 'has_written' && !(s.quotes_13 && s.quotes_13.length > 0)) return false;
      if (scope === 'apify_scraped' && !s.apify_scraped) return false;

      if (q) {
        const hay = `${s.name} ${s.city} ${s.state} ${s.locality} ${s.pincode} ${s.code}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const { key, dir } = currentSort;
    const mult = dir === 'asc' ? 1 : -1;
    filteredStores.sort((a, b) => {
      const va = a[key];
      const vb = b[key];
      if (typeof va === 'string' || typeof vb === 'string') {
        return String(va || '').localeCompare(String(vb || '')) * mult;
      }
      const na = va == null ? (dir === 'asc' ? 999999 : -999999) : Number(va);
      const nb = vb == null ? (dir === 'asc' ? 999999 : -999999) : Number(vb);
      if (na !== nb) return (na - nb) * mult;
      return (b.r90_count || 0) - (a.r90_count || 0);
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
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:28px;color:#607780;">No stores match the active filters.</td></tr>`;
    } else {
      tbody.innerHTML = slice
        .map((s) => {
          const hasQuotes = s.quotes_13 && s.quotes_13.length > 0;
          const thinCell = !s.apify_scraped
            ? `<span class="pill pill-neutral">Unscraped (4.9–5.0★)</span>`
            : s.r90_count === 0
            ? `<span class="pill pill-neutral">0 rev in 90d</span>`
            : s.r90_five_thin_pct == null
            ? `<span class="delta-flat">—</span>`
            : `<span class="pill ${s.r90_five_thin_pct >= 75 && s.r90_five_count >= 10 ? 'pill-watch' : 'pill-neutral'} mono">${s.r90_five_thin_pct}% (${s.r90_five_thin_count}/${s.r90_five_count})</span>`;

          return `
            <tr class="${hasQuotes ? 'clickable-row' : ''}" data-store="${esc(s.code)}">
              <td>
                <div class="store-name">${esc(s.name)}</div>
                <div class="store-meta">
                  <span>${esc(s.city)}, ${esc(s.state)}</span>
                  ${s.maps_url ? `· <a class="store-link" href="${esc(s.maps_url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Maps ↗</a>` : ''}
                  ${hasQuotes ? `· <button class="quote-hint-btn" type="button" data-open-store="${esc(s.code)}">${s.quotes_13.length} written 1–3★</button>` : ''}
                </div>
              </td>
              <td class="num mono">${fmtRating(s.rating)}</td>
              <td class="num">${thinCell}</td>
              <td class="num mono">${s.apify_scraped && s.r90_count > 0 ? fmtNum(s.r90_five_blank_count) : '—'}</td>
              <td class="num mono">${s.apify_scraped ? fmtNum(s.r90_count) : '—'}</td>
              <td class="num mono">${s.r90_low12_count > 0 ? `<span class="delta-neg">${s.r90_low12_count}</span>` : s.apify_scraped && s.r90_count > 0 ? '0' : '—'}</td>
              <td class="num mono">${s.r90_reply_rate_pct != null ? `<span class="${s.r90_reply_rate_pct >= 95 ? 'delta-pos' : ''}">${s.r90_reply_rate_pct}%</span>` : '—'}</td>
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

  function renderThin5Leaderboard() {
    const only75 = $('thin5-ge75').checked;
    const q = $('thin5-search').value.trim().toLowerCase();

    const list = DATA.thin5_leaderboard.filter((s) => {
      if (only75 && s.r90_five_thin_pct < 75) return false;
      if (q && !`${s.name} ${s.city} ${s.state}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const tbody = $('thin5-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:28px;color:#607780;">No high-velocity stores match the filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = list
      .map((s) => {
        const tot = Math.max(1, s.r90_five_count);
        const wBlank = (s.r90_five_blank_count / tot) * 100;
        const wShort = (s.r90_five_short_count / tot) * 100;
        const wSub = Math.max(0, 100 - wBlank - wShort);
        const pillCls = s.r90_five_thin_pct >= 85 ? 'pill-critical' : s.r90_five_thin_pct >= 75 ? 'pill-watch' : 'pill-neutral';
        return `
          <tr>
            <td class="num mono" style="color:var(--text-subtle);">${s.rank}</td>
            <td>
              <div class="store-name">${esc(s.name)}</div>
              <div class="store-meta">
                <span>${esc(s.city)}, ${esc(s.state)}</span>
                ${s.maps_url ? `· <a class="store-link" href="${esc(s.maps_url)}" target="_blank" rel="noopener noreferrer">Maps ↗</a>` : ''}
              </div>
            </td>
            <td class="num mono">${fmtRating(s.rating)}</td>
            <td class="num mono">${s.r90_five_count}</td>
            <td class="num mono">${s.r90_five_blank_count}</td>
            <td class="num mono">${s.r90_five_short_count}</td>
            <td class="num"><span class="pill ${pillCls} mono">${s.r90_five_thin_pct}%</span></td>
            <td>
              <div class="dist-bar" title="Blank: ${s.r90_five_blank_count} · <=5 words: ${s.r90_five_short_count} · >5 words: ${s.r90_five_count - s.r90_five_thin_count}">
                <div class="dist-seg-critical" style="width:${wBlank}%"></div>
                <div class="dist-seg-watch" style="width:${wShort}%"></div>
                <div class="dist-seg-strong" style="width:${wSub}%"></div>
              </div>
              <div class="dist-labels mono">
                <span>Blank:${s.r90_five_blank_count} ≤5w:${s.r90_five_short_count}</span>
                <span>&gt;5w:${s.r90_five_count - s.r90_five_thin_count}</span>
              </div>
            </td>
          </tr>`;
      })
      .join('');
  }

  function renderCities() {
    const min2 = $('city-min2').checked;
    const q = $('city-search').value.trim().toLowerCase();

    const list = DATA.cities.filter((c) => {
      if (min2 && c.store_count < 2) return false;
      if (q && !`${c.city} ${c.state}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const tbody = $('cities-tbody');
    tbody.innerHTML = list
      .map((c) => {
        const ratedCount = DATA.stores.filter((s) => s.city === c.city && s.rating != null).length || c.store_count;
        const medClass = c.lifetime_median < 4.8 ? 'delta-neg' : c.lifetime_median < 4.9 ? 'text-warn' : 'delta-pos';
        return `
          <tr class="clickable-row" data-city="${esc(c.city)}">
            <td><strong>${esc(c.city)}</strong></td>
            <td>${esc(c.state)}</td>
            <td class="num mono">${c.store_count}</td>
            <td class="num mono"><span class="${medClass}">${c.lifetime_median != null ? c.lifetime_median.toFixed(2).replace(/\.00$/, '.0') + '★' : '—'}</span></td>
            <td class="num mono">${c.below_national_median_count}/${ratedCount} (${c.below_national_median_pct}%)</td>
            <td class="num mono">${c.ceiling_48_50_count}/${ratedCount} (${c.ceiling_48_50_pct}%)</td>
            <td class="num mono">${fmtNum(c.r90_reviews)}</td>
            <td class="num mono">${c.r90_five_thin_pct != null ? `${c.r90_five_thin_pct}%` : '—'}</td>
            <td class="num mono">${c.r90_low12_count > 0 ? `<span class="delta-neg">${c.r90_low12_count}</span>` : '0'}</td>
          </tr>`;
      })
      .join('');

    tbody.querySelectorAll('tr[data-city]').forEach((tr) => {
      tr.addEventListener('click', () => {
        $('filter-state').value = '';
        $('filter-city').value = tr.dataset.city;
        $('filter-scope').value = '';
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
    const star = $('ev-star').value;
    const q = $('ev-search').value.trim().toLowerCase();

    const items = DATA.evidence_feed.filter((r) => {
      if (kind === 'substantive' && !r.is_substantive_complaint) return false;
      if (kind === 'all_written' && !r.has_text) return false;
      if (activeTagFilter && !r.tag_ids.includes(activeTagFilter)) return false;
      if (star && String(r.rating) !== star) return false;
      if (q && !`${r.text} ${r.store_name} ${r.city} ${r.state} ${r.tags.join(' ')}`.toLowerCase().includes(q)) return false;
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
            r.tags.length
              ? r.tags.map((t) => `<span class="theme-pill">${esc(t)}</span>`).join('')
              : `<span class="theme-pill theme-pill-muted">${r.is_substantive_complaint ? 'Unclassified / Non-ops' : r.has_text ? 'Too thin / positive to tag' : 'Blank rating'}</span>`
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
      <li><strong>Active India Store Catalog:</strong> <strong>${fmtNum(meta.total_active_stores)}</strong> operational stores across <strong>${meta.cities_count} cities</strong> and <strong>${meta.states_count} states</strong> (${fmtNum(meta.rated_stores)} rated, ${fmtNum(meta.total_lifetime_reviews)} lifetime Google reviews).</li>
      <li><strong>90-Day Coverage Split (Conservative Bottom-Weighted Sample):</strong> <strong>${meta.apify_scraped_stores}</strong> stores scraped newest-first via Apify (prioritizing lowest-rated stores first) = <strong>${meta.apify_stores_with_90d_reviews}</strong> stores with reviews in the 90-day window + <strong>${meta.apify_stores_zero_90d_reviews}</strong> stores with 0 reviews in 90 days; all <strong>${meta.total_active_stores - meta.apify_scraped_stores}</strong> unscraped stores sit at 4.9★–5.0★, making the 66.1% thin-5★ share and ceiling finding conservative.</li>
      <li><strong>Exact 1,553-Review Anatomy:</strong> <strong>${kpis.five_star_short_count}</strong> thin 5★ (≤5 words) + <strong>${kpis.five_star_substantive_count}</strong> written 5★ (&gt;5 words) + <strong>${kpis.five_star_blank_count}</strong> blank 5★ = <strong>${fmtNum(kpis.five_star_count)}</strong> 5★, plus <strong>${meta.total_90d_reviews - kpis.five_star_count - kpis.r90_low13_count}</strong> 4★, <strong>${kpis.r90_substantive_complaints}</strong> substantive written complaints (of <strong>${kpis.r90_written_low13_count}</strong> written 1–3★; <strong>${kpis.r90_tagged_complaints}</strong> tagged), and <strong>${kpis.r90_low13_count - kpis.r90_substantive_complaints}</strong> blank (<strong>${kpis.r90_blank_low13_count}</strong>) or too-thin-to-tag (<strong>${kpis.r90_thin_written_low13_count}</strong>) 1–3★ reviews = <strong>${fmtNum(meta.total_90d_reviews)}</strong>.</li>
      <li><strong>Owner Reply Strength:</strong> <strong>${kpis.owner_reply_rate_low13_pct}%</strong> on 1–3★ (${kpis.owner_reply_low13_count}/${kpis.r90_low13_count}), <strong>${kpis.owner_reply_rate_low12_pct}%</strong> on 1–2★ (${kpis.owner_reply_low12_count}/${kpis.r90_low12_count}), and <strong>${kpis.owner_reply_rate_five_pct}%</strong> on 5★.</li>
    `;

    $('method-themes-list').innerHTML = DATA.qualitative_tags_small_n
      .map(
        (t) => `<li><strong>${esc(t.label)} (n=${t.n} across ${t.affected_stores} stores):</strong> ${esc(t.description)}</li>`
      )
      .join('');
  }

  function openStoreModal(storeCode) {
    const s = DATA.stores.find((x) => x.code === storeCode);
    if (!s) return;
    $('modal-title').textContent = s.name;
    $('modal-subtitle').innerHTML = `${esc(s.city)}, ${esc(s.state)} · Lifetime ${fmtRating(s.rating)} (${fmtNum(s.review_count)} rev) · 90d Thin 5★: ${s.r90_five_thin_pct != null ? s.r90_five_thin_pct + '%' : '—'} ${s.maps_url ? `· <a class="store-link" href="${esc(s.maps_url)}" target="_blank" rel="noopener noreferrer">Open Google Maps ↗</a>` : ''}`;
    $('modal-body').innerHTML = s.quotes_13 && s.quotes_13.length
      ? s.quotes_13
          .map(
            (q) => `
          <div class="quote-box quote-box-low">
            <div class="quote-meta">
              <span class="mono" style="color:var(--critical);font-weight:700;">${starsText(q.rating)} (${q.rating}★) · ${esc(q.date || '')}</span>
              <span>
                ${q.tags.map((t) => `<span class="theme-pill">${esc(t)}</span>`).join(' ')}
                ${q.has_owner_reply ? `<span class="chip chip-strong" style="font-size:10px;padding:1px 6px;">Owner replied ✓</span>` : ''}
              </span>
            </div>
            <p class="quote-text">“${esc(q.text)}”</p>
          </div>`
          )
          .join('')
      : `<p class="card-sub">No substantive written 1–3★ reviews in the last 90 days.</p>`;
    $('store-modal').hidden = false;
  }

  function closeModal() {
    $('store-modal').hidden = true;
  }

  function exportFilteredCsv() {
    const headers = [
      'Store Code', 'Store Name', 'City', 'State', 'Lifetime Rating', 'Lifetime Reviews',
      'Apify 90d Scraped', '90d Reviews', '90d 5-Star Count', '90d Blank 5-Star',
      '90d <=5-Word 5-Star', '90d Thin 5-Star %', '90d 1-2 Star Count',
      '90d Owner Reply %', 'Google Maps URL',
    ];
    const rows = filteredStores.map((s) => [
      s.code, s.name, s.city, s.state, s.rating ?? '', s.review_count,
      s.apify_scraped ? 'Yes' : 'No', s.r90_count, s.r90_five_count, s.r90_five_blank_count,
      s.r90_five_short_count, s.r90_five_thin_pct ?? '', s.r90_low12_count,
      s.r90_reply_rate_pct ?? '', s.maps_url || '',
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
