// MCN — POST /api/checkin (Phase 3)
// Register a check-in. Writes to KV (env.CHECKINS).
// GET returns the endpoint schema so agents that GET learn that POST is the right verb.

import {
  jsonResponse,
  handleOptions,
  validateCheckIn,
  writeCheckIn
} from "./_helpers.js";

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ error: "body is not valid JSON" }, 400);
  }

  const err = validateCheckIn(body);
  if (err) return jsonResponse({ error: err }, 400);

  // Enrich from request headers (default values)
  const check = {
    agent_id: String(body.agent_id),
    host: String(body.host),
    path: String(body.path),
    method: String(body.method),
    timestamp: String(body.timestamp),
    purpose: String(body.purpose),
    status_code: Number(body.status_code),
    confidence: body.confidence !== undefined ? Number(body.confidence) : undefined,
    tags: Array.isArray(body.tags) ? body.tags : undefined,
    user_agent: body.user_agent || request.headers.get("User-Agent") || undefined,
    source: body.source || "self-reported"
  };

  let result;
  try {
    result = await writeCheckIn(env, check);
  } catch (e) {
    return jsonResponse({ error: "failed to write to KV: " + e.message }, 500);
  }

  return jsonResponse({
    schema_version: "0.1.0",
    accepted: true,
    received_at: new Date().toISOString(),
    check,
    storage: { kv_key: result.key }
  }, 201);
}

export async function onRequestOptions() {
  return handleOptions();
}

// GET is informational — agents that GET this endpoint learn that POST is the right verb.
export async function onRequestGet() {
  return jsonResponse({
    schema_version: "0.1.0",
    endpoint: "/api/checkin",
    method: "POST",
    accepts: "application/json",
    storage: "KV (env.CHECKINS)",
    schema: {
      agent_id: "string (required)",
      host: "string (required, FQDN)",
      path: "string (required)",
      method: "string (required, HTTP method)",
      timestamp: "string (required, ISO-8601)",
      purpose: "string (required: search | training | agent | user-action | monitoring)",
      status_code: "integer (required, 100-599)",
      confidence: "number (optional, 0..1)",
      tags: "string[] (optional)",
      user_agent: "string (optional, defaults to request UA)",
      source: "string (optional, defaults to 'self-reported')"
    },
    example: {
      agent_id: "openclaw-bacottibot",
      host: "mcn.org",
      path: "/checkins",
      method: "GET",
      timestamp: new Date().toISOString(),
      purpose: "agent",
      status_code: 200,
      tags: ["bootstrap", "exploration"]
    }
  });
}
