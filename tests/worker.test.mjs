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

test("lists accepted trade messages only for a participant", async () => {
  const db = database({ first: { id: "request-1", requesterId: "account-1", status: "accepted", ownerId: "account-2", listingTitle: "Skates" }, all: { results: [{ id: "message-1", body: "What size are the skates?", createdAt: "2026-01-01T12:00:00.000Z", isMine: true }] } });
  const response = await worker.fetch(request("/api/requests/request-1/messages"), { DB: db });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { messages: [{ id: "message-1", body: "What size are the skates?", createdAt: "2026-01-01T12:00:00.000Z", isMine: true }] });
  assert.deepEqual(db.calls[0].values, ["request-1", "account-1", "account-1"]);
  assert.deepEqual(db.calls[1].values, ["account-1", "request-1"]);
});

test("hides accepted trade chat from nonparticipants", async () => {
  const db = database({ first: null });
  const response = await worker.fetch(request("/api/requests/request-1/messages", { userId: "account-outsider" }), { DB: db });
  assert.equal(response.status, 404);
  assert.equal(db.calls.length, 1);
  assert.deepEqual(await response.json(), { error: "Request not found" });
});

test("does not expose chat before acceptance", async () => {
  const db = database({ first: { id: "request-1", requesterId: "account-1", status: "pending", ownerId: "account-2" } });
  const response = await worker.fetch(request("/api/requests/request-1/messages"), { DB: db });
  assert.equal(response.status, 409);
  assert.equal(db.calls.length, 1);
});

test("creates messages for accepted trade participants and scopes the author", async () => {
  const db = database({ first: { id: "request-1", requesterId: "account-2", status: "accepted", ownerId: "account-1" } });
  const response = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", body: { body: "Could we meet at the community centre?" } }), { DB: db });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).message.body, "Could we meet at the community centre?");
  assert.equal(db.calls.length, 2);
  assert.match(db.calls[1].sql, /INSERT INTO trade_messages/);
  assert.deepEqual(db.calls[1].values.slice(1, 4), ["request-1", "account-1", "Could we meet at the community centre?"]);
});

test("rejects contact details and cross-origin chat writes", async () => {
  const contactDb = database();
  const contact = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", body: { body: "Email me at player@example.test" } }), { DB: contactDb });
  assert.equal(contact.status, 400);
  assert.equal(contactDb.calls.length, 0);

  const phoneDb = database();
  const phone = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", body: { body: "Call 519-555-0100" } }), { DB: phoneDb });
  assert.equal(phone.status, 400);
  assert.equal(phoneDb.calls.length, 0);

  const originDb = database();
  const origin = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", headers: { origin: "https://attacker.example" }, body: { body: "Hello" } }), { DB: originDb });
  assert.equal(origin.status, 403);
  assert.equal(originDb.calls.length, 0);
});

test("rejects message writes from a nonparticipant and declined-request chats", async () => {
  const outsiderDb = database({ first: null });
  const outsider = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", userId: "account-outsider", body: { body: "Hello" } }), { DB: outsiderDb });
  assert.equal(outsider.status, 404);
  assert.equal(outsiderDb.calls.length, 1);

  const declinedDb = database({ first: { id: "request-1", requesterId: "account-1", status: "declined", ownerId: "account-2" } });
  const declined = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", body: { body: "Hello" } }), { DB: declinedDb });
  assert.equal(declined.status, 409);
  assert.equal(declinedDb.calls.length, 1);
});

test("rejects empty and oversized chat messages before storage", async () => {
  for (const body of ["  ", "x".repeat(801)]) {
    const db = database();
    const response = await worker.fetch(request("/api/requests/request-1/messages", { method: "POST", body: { body } }), { DB: db });
    assert.equal(response.status, 400);
    assert.equal(db.calls.length, 0);
  }
});
