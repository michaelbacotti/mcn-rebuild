// MCN — GET /api/summary
// Aggregate counts (total check-ins, unique agents, total sources, total capsule entries).
// Reads from Analytics Engine via SQL + KV (capsule count).

import { jsonResponse, handleOptions, withCors } from "./_helpers.js";

export async function onRequestGet(context) {
  return aggregate(context.env);
}

export async function onRequestOptions() {
  return handleOptions();
}

export async function onRequest() {
  return new Response("Method Not Allowed", { status: 405 });
}

async function aggregate(env) {
  const window = "7";
  let total_checkins = 0;
  let unique_agents = 0;
  let purpose_distribution = { search: 0, training: 0, agent: 0, "user-action": 0, monitoring: 0 };
  let by_agent_type = {};
  let earliest = null;
  let latest = null;

  try {
    const rows = await env.AE.query({
      sql: `
        SELECT
          COUNT() AS total,
          COUNT(DISTINCT blob1) AS agents,
          MIN(timestamp) AS earliest,
          MAX(timestamp) AS latest
        FROM mcn_checkins
        WHERE timestamp > NOW() - INTERVAL '${window}' DAY
      `
    });
    if (rows && rows.length) {
      const r = rows[0];
      total_checkins = Number(r.total) || 0;
      unique_agents = Number(r.agents) || 0;
      earliest = r.earliest || null;
      latest = r.latest || null;
    }
  } catch (e) {
    // AE may have zero data on a fresh dataset; treat as 0.
    console.error("AE query failed (likely empty dataset):", e.message);
  }

  try {
    const rows = await env.AE.query({
      sql: `
        SELECT
          blob4 AS purpose,
          COUNT() AS n
        FROM mcn_checkins
        WHERE timestamp > NOW() - INTERVAL '${window}' DAY
        GROUP BY blob4
      `
    });
    for (const r of rows || []) {
      const p = r.purpose || "unknown";
      purpose_distribution[p] = Number(r.n) || 0;
    }
  } catch (e) {
    /* empty */
  }

  // Capsule count via KV
  let total_capsule_entries = 0;
  try {
    const list = await env.CAPSULE.list({ prefix: "capsule:", limit: 1000 });
    total_capsule_entries = list.keys.length;
  } catch (e) { /* empty */ }

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    total_checkins,
    unique_agents,
    total_capsule_entries,
    purpose_distribution,
    window: {
      since: new Date(Date.now() - Number(window) * 86400_000).toISOString(),
      until: new Date().toISOString()
    },
    earliest_seen: earliest,
    latest_seen: latest
  });
}
