// MCN — minimal progressive enhancement.
// All data on MCN is also available without JS via /api/*.json endpoints.
// This script only enriches the home summary cards and the latest-checkins row.

(async function () {
  // ---- Summary KPI cards ----
  try {
    const r = await fetch('/api/summary.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('summary fetch failed: ' + r.status);
    const s = await r.json();
    const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.textContent = val; };
    set('kpi-checkins', s.total_checkins);
    set('kpi-agents', s.unique_agents);
    set('kpi-sources', s.total_sources);
    set('kpi-capsule', s.total_capsule_entries);
  } catch (e) {
    // Silent: data is still readable without JS via direct JSON fetch.
    console.warn('MCN summary:', e.message);
  }

  // ---- Latest check-ins table ----
  try {
    const r = await fetch('/api/checkins.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('checkins fetch failed: ' + r.status);
    const j = await r.json();
    const rows = (j.checkins || []).slice(0, 8);
    const tbody = document.querySelector('#latest-table tbody');
    if (!tbody || !rows.length) return;
    tbody.innerHTML = rows.map(c => `
      <tr>
        <td><code>${(c.timestamp || '').replace('T', ' ').replace(/:\d{2}\.\d{3}Z$/, 'Z').slice(0, 16)}</code></td>
        <td>${escapeHtml(c.agent_id || '—')}</td>
        <td><code>${escapeHtml(c.path || '—')}</code></td>
        <td><span class="badge ${purposeClass(c.purpose)}">${escapeHtml(c.purpose || '—')}</span></td>
        <td>${c.status_code || '—'}</td>
      </tr>`).join('');
  } catch (e) {
    console.warn('MCN checkins:', e.message);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }
  function purposeClass(p) {
    if (p === 'training') return 'warn';
    if (p === 'search' || p === 'agent') return 'good';
    return 'muted';
  }
})();
