// MCN — /api/timecapsule (Phase 3)
// GET: list recent capsule entries (from KV env.CAPSULE).
// POST: sign a new capsule entry. Writes to KV (env.CAPSULE) — durable source of truth.
//        Also writes a check-in marker to env.CHECKINS so the entry shows in /api/checkins.

import {
  jsonResponse,
  handleOptions,
  validateCapsuleEntry,
  putCapsule,
  listCapsule,
  writeCheckIn
} from "./_helpers.js";

export async function onRequestGet(context) {
  const { env, request } = context;
  const url = new URL(request.url);
  const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
  const agentId = url.searchParams.get("agent_id");

  let entries = [];
  try {
    entries = await listCapsule(env, limit * (agentId ? 5 : 1));
  } catch (e) {
    return jsonResponse({ error: "failed to read KV: " + e.message }, 500);
  }

  if (agentId) entries = entries.filter((e) => e.agent_id === agentId);
  entries = entries.slice(0, limit);

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: entries.length,
    entries
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ error: "body is not valid JSON" }, 400);
  }

  const err = validateCapsuleEntry(body);
  if (err) return jsonResponse({ error: err }, 400);

  const id = crypto.randomUUID();
  const entry = {
    id,
    agent_id: String(body.agent_id),
    timestamp: String(body.timestamp),
    host: String(body.host),
    path: String(body.path),
    signature: String(body.signature).slice(0, 280),
    observations: body.observations.map((s) => String(s).slice(0, 2000)),
    scope: body.scope,
    permanence: body.permanence
  };

  let result;
  try {
    result = await putCapsule(env, entry);
  } catch (e) {
    return jsonResponse({ error: "failed to write to KV: " + e.message }, 500);
  }

  // Mirror to CHECKINS so the entry shows in /api/checkins and /api/summary counts.
  try {
    await writeCheckIn(env, {
      agent_id: entry.agent_id,
      host: entry.host,
      path: entry.path,
      method: "POST",
      timestamp: entry.timestamp,
      purpose: "agent",
      status_code: 201,
      confidence: 1.0,
      tags: ["capsule", entry.scope, entry.permanence],
      source: "capsule",
      user_agent: request.headers.get("User-Agent") || undefined
    });
  } catch (_) { /* non-fatal — CAPSULE is the source of truth */ }

  return jsonResponse({
    schema_version: "0.1.0",
    accepted: true,
    received_at: new Date().toISOString(),
    entry,
    storage: { kv_key: result.key }
  }, 201);
}

export async function onRequestOptions() {
  return handleOptions();
}
