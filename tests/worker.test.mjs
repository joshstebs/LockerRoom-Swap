import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/worker.js";

function request(path, { method = "GET", body, headers = {}, userId = "account-1", email = "one@example.test" } = {}) {
  const values = new Headers(headers);
  const requestUrl = `https://lockerroom-swap.jstebs.chatgpt.site${path}`;
  if (!["GET", "HEAD"].includes(method) && !Object.keys(headers).some(key => key.toLowerCase() === "origin")) values.set("origin", new URL(requestUrl).origin);
  if (userId) values.set("oai-authenticated-user-id", userId);
  if (email) values.set("oai-authenticated-user-email", email);
  if (body !== undefined) values.set("content-type", "application/json");
  return new Request(requestUrl, { method, headers: values, body: body === undefined ? undefined : JSON.stringify(body) });
}
function database({ all = { results: [] }, first = null, run = { meta: { changes: 1 } }, firstResults = [] } = {}) {
  const calls = [];
  const db = { calls, prepare(sql) { const call = { sql, values: [] }; calls.push(call); return { bind(...values) { call.values = values; return { all: async () => all, first: async () => firstResults.length ? firstResults.shift() : first, run: async () => run }; } }; } };
  return db;
}
const validListing = overrides => ({ title: "Youth hockey skates", description: "Good condition, sharpened this season.", sport: "Hockey", itemType: "Footwear", size: "Youth M", condition: "Good", exchangeType: "Trade", region: "Windsor-Essex", ...overrides });

test("requires Sites identity before APIs or pages are served", async () => {
  const db = database();
  const api = await worker.fetch(new Request("https://lockerroom-swap.jstebs.chatgpt.site/api/listings"), { DB: db });
  assert.equal(api.status, 401);
  assert.equal(api.headers.get("cache-control"), "no-store");
  assert.deepEqual(await api.json(), { error: "Authentication required" });
  assert.equal(db.calls.length, 0);

  const page = await worker.fetch(new Request("https://lockerroom-swap.jstebs.chatgpt.site/listings?q=skates"), { ASSETS: { fetch: async () => new Response("app") } });
  assert.equal(page.status, 302);
  assert.equal(new URL(page.headers.get("location")).searchParams.get("return_to"), "/listings?q=skates");
});

test("returns current account details without caching", async () => {
  const response = await worker.fetch(request("/api/session"), { DB: database() });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { user: { id: "account-1", name: "one@example.test", email: "one@example.test" } });
});

test("reports missing database configuration without exposing internals", async () => {
  const response = await worker.fetch(request("/api/listings"), {});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Storage is not configured" });
});

test("creates validated listings scoped to the authenticated account", async () => {
  const db = database();
  const response = await worker.fetch(request("/api/listings", { method: "POST", body: validListing({ exchangeType: "For sale", price: "24.50" }) }), { DB: db });
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.listing.title, "Youth hockey skates");
  assert.equal(result.listing.priceCents, 2450);
  assert.match(db.calls[0].sql, /owner_id/);
  assert.equal(db.calls[0].values[1], "account-1");
});

test("rejects invalid listing fields before touching storage", async () => {
  const db = database();
  const response = await worker.fetch(request("/api/listings", { method: "POST", body: validListing({ sport: "Invented sport" }) }), { DB: db });
  assert.equal(response.status, 400);
  assert.equal(db.calls.length, 0);
});

test("rejects cross-origin writes before touching storage", async () => {
  const db = database();
  const response = await worker.fetch(request("/api/listings", { method: "POST", headers: { origin: "https://attacker.example" }, body: validListing() }), { DB: db });
  assert.equal(response.status, 403);
  assert.equal(db.calls.length, 0);
});


test("requires a same-origin header on browser writes", async () => {
  const missingOrigin = await worker.fetch(request("/api/listings", { method: "POST", headers: { origin: "" }, body: validListing() }), { DB: database() });
  assert.equal(missingOrigin.status, 403);
  const sameOriginDb = database();
  const sameOrigin = await worker.fetch(request("/api/listings", { method: "POST", headers: { origin: "https://lockerroom-swap.jstebs.chatgpt.site" }, body: validListing() }), { DB: sameOriginDb });
  assert.equal(sameOrigin.status, 201);
});

test("caps JSON request bodies", async () => {
  const db = database();
  const response = await worker.fetch(request("/api/listings", { method: "POST", headers: { "content-length": "20000" }, body: validListing() }), { DB: db });
  assert.equal(response.status, 413);
  assert.equal(db.calls.length, 0);
});

test("keeps browse filters parameterized and scopes personal listings by account", async () => {
  const db = database();
  const response = await worker.fetch(request("/api/listings?mine=true&q=%27%20OR%201%3D1&sport=Hockey&size=Youth%20M"), { DB: db });
  assert.equal(response.status, 200);
  assert.match(db.calls[0].sql, /owner_id = \?/);
  assert.match(db.calls[0].sql, /title LIKE \?/);
  assert.deepEqual(db.calls[0].values, ["account-1", "Hockey", "Youth M", "%\' OR 1=1%", "%\' OR 1=1%", "%\' OR 1=1%"]);
});

test("updates and archives listings only through owner-scoped statements", async () => {
  const updateDb = database();
  const update = await worker.fetch(request("/api/listings/listing-7", { method: "PATCH", body: validListing({ title: "Updated skates" }) }), { DB: updateDb });
  assert.equal(update.status, 200);
  assert.match(updateDb.calls[0].sql, /WHERE id = \? AND owner_id = \?/);
  assert.equal(updateDb.calls[0].values.at(-1), "account-1");

  const archiveDb = database();
  const archive = await worker.fetch(request("/api/listings/listing-7", { method: "DELETE" }), { DB: archiveDb });
  assert.equal(archive.status, 200);
  assert.match(archiveDb.calls[0].sql, /owner_id = \?/);
  assert.equal(archiveDb.calls[0].values.at(-1), "account-1");
});

test("does not allow requests for own listings", async () => {
  const db = database({ first: { id: "listing-1", ownerId: "account-1", status: "active" } });
  const response = await worker.fetch(request("/api/requests", { method: "POST", body: { listingId: "listing-1" } }), { DB: db });
  assert.equal(response.status, 400);
  assert.equal(db.calls.length, 1);
});

test("prevents duplicate trade requests", async () => {
  const db = database({ firstResults: [{ id: "listing-1", ownerId: "account-2", status: "active" }, { id: "request-old" }] });
  const response = await worker.fetch(request("/api/requests", { method: "POST", body: { listingId: "listing-1", message: "Would you trade?" } }), { DB: db });
  assert.equal(response.status, 409);
  assert.equal(db.calls.length, 2);
});

test("creates trade requests for an active listing and current user", async () => {
  const db = database({ firstResults: [{ id: "listing-1", ownerId: "account-2", status: "active" }, null] });
  const response = await worker.fetch(request("/api/requests", { method: "POST", body: { listingId: "listing-1", message: "Would you trade?" } }), { DB: db });
  assert.equal(response.status, 201);
  assert.match(db.calls[2].sql, /INSERT INTO trade_requests/);
  assert.equal(db.calls[2].values[2], "account-1");
});

test("accepts or declines requests only when they concern the user's listing", async () => {
  const db = database();
  const response = await worker.fetch(request("/api/requests/request-1", { method: "PATCH", body: { status: "accepted" } }), { DB: db });
  assert.equal(response.status, 200);
  assert.match(db.calls[0].sql, /listing_id IN \(SELECT id FROM listings WHERE owner_id = \?\)/);
  assert.equal(db.calls[0].values.at(-1), "account-1");
});

test("rejects invalid request decisions and unsupported methods", async () => {
  const invalid = await worker.fetch(request("/api/requests/request-1", { method: "PATCH", body: { status: "approved" } }), { DB: database() });
  assert.equal(invalid.status, 400);
  const method = await worker.fetch(request("/api/listings", { method: "DELETE" }), { DB: database() });
  assert.equal(method.status, 405);
});

test("serves authenticated assets with a restrictive browser policy", async () => {
  const response = await worker.fetch(request("/"), { ASSETS: { fetch: async () => new Response("app") } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("keeps line breaks in listing descriptions and request messages", async () => {
  const db = database({ first: { id: "listing-1", ownerId: "account-2", status: "active" }, firstResults: [{ id: "listing-1", ownerId: "account-2", status: "active" }, null] });
  const listing = await worker.fetch(request("/api/listings", { method: "POST", body: validListing({ description: "Size 4.\r\nLaces replaced.\n\nNo cracks." }) }), { DB: db });
  assert.equal(listing.status, 201);
  assert.equal((await listing.json()).listing.description, "Size 4.\nLaces replaced.\n\nNo cracks.");

  const sent = await worker.fetch(request("/api/requests", { method: "POST", body: { listingId: "listing-1", message: "Hi!\nWould you trade for size 5?" } }), { DB: db });
  assert.equal(sent.status, 201);
  assert.equal(db.calls.at(-1).values[3], "Hi!\nWould you trade for size 5?");
});

test("rejects other control characters and over-long messages instead of replacing them", async () => {
  const bad = await worker.fetch(request("/api/listings", { method: "POST", body: validListing({ description: "bad\u0007bell" }) }), { DB: database() });
  assert.equal(bad.status, 400);
  const db = database();
  const long = await worker.fetch(request("/api/requests", { method: "POST", body: { listingId: "listing-1", message: "x".repeat(501) } }), { DB: db });
  assert.equal(long.status, 400);
  assert.equal(db.calls.length, 0);
});

test("reports a concurrent duplicate trade request as a conflict", async () => {
  const db = database({ firstResults: [{ id: "listing-1", ownerId: "account-2", status: "active" }, null] });
  const prepare = db.prepare.bind(db);
  db.prepare = sql => {
    const statement = prepare(sql);
    if (!sql.startsWith("INSERT INTO trade_requests")) return statement;
    return { bind: () => ({ run: async () => { throw new Error("D1_ERROR: UNIQUE constraint failed: trade_requests.listing_id, trade_requests.requester_id"); } }) };
  };
  const response = await worker.fetch(request("/api/requests", { method: "POST", body: { listingId: "listing-1" } }), { DB: db });
  assert.equal(response.status, 409);
});
