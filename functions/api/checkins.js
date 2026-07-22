// MCN — GET /api/checkins
// Recent check-in stream from Analytics Engine, newest first.
// Query params: ?limit=N (default 50, max 500), ?agent_id=...

import { jsonResponse, handleOptions } from "./_helpers.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  let limit = Math.min(Number(url.searchParams.get("limit") || 50), 500);
  const agentId = url.searchParams.get("agent_id");

  // The binding `AE` does NOT support parameterized SQL (no `?` placeholders).
  // We must safely inline values; agent_id from a query param is user-controlled,
  // so sanitize aggressively to prevent SQL injection.
  const safeAgentId = agentId ? agentId.replace(/[^a-zA-Z0-9_.\-:]/g, "").slice(0, 96) : null;

  const where = safeAgentId
    ? `WHERE timestamp > NOW() - INTERVAL '7' DAY AND blob1 = '${safeAgentId}'`
    : `WHERE timestamp > NOW() - INTERVAL '7' DAY`;

  let rows = [];
  try {
    const result = await env.AE.query({
      sql: `
        SELECT
          blob1 AS agent_id,
          blob2 AS host,
          blob3 AS path,
          blob4 AS purpose,
          blob5 AS method,
          double1 AS status_code,
          double2 AS confidence,
          blob6 AS user_agent,
          blob8 AS tags,
          timestamp
        FROM mcn_checkins
        ${where}
        ORDER BY timestamp DESC
        LIMIT ${limit}
      `
    });
    rows = result || [];
  } catch (e) {
    console.error("AE query failed:", e.message);
    rows = [];
  }

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: rows.length,
    checkins: rows.map((r) => ({
      agent_id: r.agent_id,
      host: r.host,
      path: r.path,
      purpose: r.purpose,
      method: r.method,
      status_code: r.status_code,
      confidence: r.confidence,
      user_agent: r.user_agent,
      tags: (r.tags || "").split(",").filter(Boolean),
      timestamp: typeof r.timestamp === "number"
        ? new Date(r.timestamp / 1e6).toISOString()  // AE returns nanoseconds
        : r.timestamp
    }))
  });
}

export async function onRequestOptions() {
  return handleOptions();
}
