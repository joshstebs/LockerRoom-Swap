import { chatGPTSignOutPath, requireChatGPTUser } from "./sites-auth.js";

const MAX_BODY_BYTES = 16_384;
const SPORTS = new Set(["Baseball", "Basketball", "Football", "Hockey", "Soccer", "Other"]);
const ITEM_TYPES = new Set(["Equipment", "Footwear", "Apparel", "Protective gear", "Other"]);
const SIZES = new Set(["Youth XS", "Youth S", "Youth M", "Youth L", "Youth XL", "Adult S", "Adult M", "Adult L", "Adult XL", "One size"]);
const CONDITIONS = new Set(["New", "Like new", "Good", "Fair"]);
const EXCHANGE_TYPES = new Set(["Trade", "Free", "For sale"]);
const REQUEST_STATUSES = new Set(["accepted", "declined"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const api = url.pathname.startsWith("/api/");
    const auth = requireChatGPTUser(request, { api });
    if (auth.response) return auth.response;
    try {
      if (api) {
        if (!env?.DB) return apiError("Storage is not configured", 503);
        return await handleApi(request, env.DB, auth.user);
      }
      if (url.pathname === "/signout") return Response.redirect(new URL(chatGPTSignOutPath("/"), request.url), 302);
      if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET, HEAD");
      const asset = await env?.ASSETS?.fetch(request);
      if (!asset) return new Response("LockerRoom Swap assets are not configured", { status: 503 });
      const headers = new Headers(asset.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      return new Response(asset.body, { status: asset.status, headers: withSecurityHeaders(headers) });
    } catch {
      return api ? apiError("Request could not be completed", 500) : new Response("Request could not be completed", { status: 500, headers: withSecurityHeaders(new Headers()) });
    }
  },
};

async function handleApi(request, db, user) {
  const url = new URL(request.url);
  if (url.pathname === "/api/session" && request.method === "GET") return apiJson({ user: { id: user.userId, name: user.displayName, email: user.email } });
  if (url.pathname === "/api/listings") {
    if (request.method === "GET") return listListings(url, db, user);
    if (request.method === "POST") return writeGuard(request) || createListing(request, db, user);
    return methodNotAllowed("GET, POST");
  }
  const listingMatch = url.pathname.match(/^\/api\/listings\/([a-zA-Z0-9-]{1,64})$/);
  if (listingMatch) {
    if (request.method === "PATCH") return writeGuard(request) || updateListing(request, db, user, listingMatch[1]);
    if (request.method === "DELETE") return writeGuard(request) || archiveListing(db, user, listingMatch[1]);
    return methodNotAllowed("PATCH, DELETE");
  }
  if (url.pathname === "/api/requests") {
    if (request.method === "GET") return listRequests(db, user);
    if (request.method === "POST") return writeGuard(request) || createRequest(request, db, user);
    return methodNotAllowed("GET, POST");
  }
  const messagesMatch = url.pathname.match(/^\/api\/requests\/([a-zA-Z0-9-]{1,64})\/messages$/);
  if (messagesMatch) {
    if (request.method === "GET") return listTradeMessages(db, user, messagesMatch[1]);
    if (request.method === "POST") return writeGuard(request) || createTradeMessage(request, db, user, messagesMatch[1]);
    return methodNotAllowed("GET, POST");
  }
  const requestMatch = url.pathname.match(/^\/api\/requests\/([a-zA-Z0-9-]{1,64})$/);
  if (requestMatch) {
    if (request.method === "PATCH") return writeGuard(request) || updateRequest(request, db, user, requestMatch[1]);
    return methodNotAllowed("PATCH");
  }
  return apiError("Not found", 404);
}

function writeGuard(request) {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const origin = request.headers.get("origin");
  if (!origin) return apiError("Origin header required", 403);
  try { if (new URL(origin).origin === new URL(request.url).origin) return null; } catch { /* deny malformed origin */ }
  return apiError("Cross-origin request rejected", 403);
}

async function listListings(url, db, user) {
  const mine = url.searchParams.get("mine") === "true";
  const q = cleanText(url.searchParams.get("q"), 80) || "";
  const sportValue = url.searchParams.get("sport");
  const sizeValue = url.searchParams.get("size");
  const filters = ["status = 'active'"];
  const values = [];
  if (mine) { filters.push("owner_id = ?"); values.push(user.userId); }
  if (SPORTS.has(sportValue)) { filters.push("sport = ?"); values.push(sportValue); }
  if (SIZES.has(sizeValue)) { filters.push("size = ?"); values.push(sizeValue); }
  if (q) { filters.push("(title LIKE ? OR description LIKE ? OR region LIKE ?)"); const pattern = `%${q}%`; values.push(pattern, pattern, pattern); }
  const sql = `SELECT id, title, description, sport, item_type AS itemType, size, condition, exchange_type AS exchangeType, price_cents AS priceCents, region, created_at AS createdAt FROM listings WHERE ${filters.join(" AND ")} ORDER BY created_at DESC LIMIT 100`;
  const result = await db.prepare(sql).bind(...values).all();
  return apiJson({ listings: result.results || [] });
}

async function createListing(request, db, user) {
  const parsed = await readJson(request);
  if (parsed.response) return parsed.response;
  const validation = validateListing(parsed.value);
  if (validation.error) return apiError(validation.error, 400);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const x = validation.value;
  await db.prepare("INSERT INTO listings (id, owner_id, title, description, sport, item_type, size, condition, exchange_type, price_cents, region, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)")
    .bind(id, user.userId, x.title, x.description, x.sport, x.itemType, x.size, x.condition, x.exchangeType, x.priceCents, x.region, now, now).run();
  return apiJson({ listing: { id, ...x, createdAt: now, status: "active" } }, 201);
}

async function updateListing(request, db, user, id) {
  const parsed = await readJson(request);
  if (parsed.response) return parsed.response;
  const validation = validateListing(parsed.value);
  if (validation.error) return apiError(validation.error, 400);
  const x = validation.value;
  const result = await db.prepare("UPDATE listings SET title = ?, description = ?, sport = ?, item_type = ?, size = ?, condition = ?, exchange_type = ?, price_cents = ?, region = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'active'")
    .bind(x.title, x.description, x.sport, x.itemType, x.size, x.condition, x.exchangeType, x.priceCents, x.region, new Date().toISOString(), id, user.userId).run();
  if (!result.meta?.changes) return apiError("Listing not found", 404);
  return apiJson({ updated: true });
}

async function archiveListing(db, user, id) {
  const result = await db.prepare("UPDATE listings SET status = 'archived', updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'active'")
    .bind(new Date().toISOString(), id, user.userId).run();
  if (!result.meta?.changes) return apiError("Listing not found", 404);
  return apiJson({ archived: true });
}

async function listRequests(db, user) {
  const result = await db.prepare("SELECT r.id, r.listing_id AS listingId, r.status, r.message, r.created_at AS createdAt, l.title AS listingTitle, CASE WHEN l.owner_id = ? THEN 'incoming' ELSE 'outgoing' END AS direction FROM trade_requests r JOIN listings l ON l.id = r.listing_id WHERE r.requester_id = ? OR l.owner_id = ? ORDER BY r.created_at DESC LIMIT 100")
    .bind(user.userId, user.userId, user.userId).all();
  return apiJson({ requests: result.results || [] });
}

async function createRequest(request, db, user) {
  const parsed = await readJson(request);
  if (parsed.response) return parsed.response;
  const listingId = cleanText(parsed.value?.listingId, 64);
  const message = cleanText(parsed.value?.message, 500) || "I'm interested in this item.";
  if (!listingId || !/^[a-zA-Z0-9-]+$/.test(listingId)) return apiError("Choose a valid listing", 400);
  const listing = await db.prepare("SELECT id, owner_id AS ownerId, status FROM listings WHERE id = ?").bind(listingId).first();
  if (!listing || listing.status !== "active") return apiError("Listing not found", 404);
  if (listing.ownerId === user.userId) return apiError("You cannot request your own listing", 400);
  const existing = await db.prepare("SELECT id FROM trade_requests WHERE listing_id = ? AND requester_id = ?").bind(listingId, user.userId).first();
  if (existing) return apiError("You already sent a request for this listing", 409);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO trade_requests (id, listing_id, requester_id, status, message, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)")
    .bind(id, listingId, user.userId, message, now, now).run();
  return apiJson({ request: { id, listingId, status: "pending", createdAt: now } }, 201);
}

async function getAcceptedTrade(db, user, id) {
  return db.prepare("SELECT r.id, r.requester_id AS requesterId, r.status, l.owner_id AS ownerId, l.title AS listingTitle FROM trade_requests r JOIN listings l ON l.id = r.listing_id WHERE r.id = ? AND (r.requester_id = ? OR l.owner_id = ?)")
    .bind(id, user.userId, user.userId).first();
}

async function listTradeMessages(db, user, requestId) {
  const trade = await getAcceptedTrade(db, user, requestId);
  if (!trade) return apiError("Request not found", 404);
  if (trade.status !== "accepted") return apiError("Chat is available after a request is accepted", 409);
  const result = await db.prepare("SELECT id, body, created_at AS createdAt, CASE WHEN author_id = ? THEN 1 ELSE 0 END AS isMine FROM trade_messages WHERE request_id = ? ORDER BY created_at ASC LIMIT 200")
    .bind(user.userId, requestId).all();
  return apiJson({ messages: (result.results || []).map(message => ({ ...message, isMine: Boolean(message.isMine) })) });
}

async function createTradeMessage(request, db, user, requestId) {
  const parsed = await readJson(request);
  if (parsed.response) return parsed.response;
  const body = cleanText(parsed.value?.body, 800);
  if (!body) return apiError("Write a message up to 800 characters", 400);
  if (containsContactDetails(body)) return apiError("Keep phone numbers, email addresses, and contact handles out of chat", 400);
  const trade = await getAcceptedTrade(db, user, requestId);
  if (!trade) return apiError("Request not found", 404);
  if (trade.status !== "accepted") return apiError("Chat is available after a request is accepted", 409);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO trade_messages (id, request_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, requestId, user.userId, body, now).run();
  return apiJson({ message: { id, body, createdAt: now, isMine: true } }, 201);
}

function containsContactDetails(text) {
  const email = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i;
  const phone = /(?:^|\D)(?:\+?1[ .()-]?)?(?:\(?\d{3}\)?[ .-]?)\d{3}[ .-]?\d{4}(?:\D|$)/;
  const handle = /(?:^|\s)@[a-z0-9_]{3,}/i;
  return email.test(text) || phone.test(text) || handle.test(text);
}

async function updateRequest(request, db, user, id) {
  const parsed = await readJson(request);
  if (parsed.response) return parsed.response;
  const status = parsed.value?.status;
  if (!REQUEST_STATUSES.has(status)) return apiError("Choose accepted or declined", 400);
  const result = await db.prepare("UPDATE trade_requests SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending' AND listing_id IN (SELECT id FROM listings WHERE owner_id = ?)")
    .bind(status, new Date().toISOString(), id, user.userId).run();
  if (!result.meta?.changes) return apiError("Request not found", 404);
  return apiJson({ updated: true, status });
}

function validateListing(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Listing details are required" };
  const title = cleanText(input.title, 100);
  const description = cleanText(input.description, 800) || "";
  const sport = cleanText(input.sport, 30);
  const itemType = cleanText(input.itemType, 30);
  const size = cleanText(input.size, 20);
  const condition = cleanText(input.condition, 20);
  const exchangeType = cleanText(input.exchangeType, 20);
  const region = cleanText(input.region, 80);
  if (!title || !description || !region) return { error: "Add a title, description, and city or region" };
  if (!SPORTS.has(sport) || !ITEM_TYPES.has(itemType) || !SIZES.has(size) || !CONDITIONS.has(condition) || !EXCHANGE_TYPES.has(exchangeType)) return { error: "Choose valid sport, item type, size, condition, and exchange details" };
  let priceCents = null;
  if (exchangeType === "For sale") {
    const price = String(input.price ?? "");
    if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(price)) return { error: "Enter a sale price from $0.01 to $10,000.00" };
    priceCents = Math.round(Number(price) * 100);
    if (priceCents < 1 || priceCents > 1_000_000) return { error: "Enter a sale price from $0.01 to $10,000.00" };
  }
  return { value: { title, description, sport, itemType, size, condition, exchangeType, priceCents, region } };
}

async function readJson(request) {
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) return { response: apiError("Send JSON request data", 415) };
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return { response: apiError("Request is too large", 413) };
  const reader = request.body?.getReader();
  if (!reader) return { response: apiError("Request body is required", 400) };
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel(); return { response: apiError("Request is too large", 413) }; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return { value: JSON.parse(new TextDecoder().decode(bytes)) }; } catch { return { response: apiError("Invalid JSON", 400) }; }
}

function cleanText(value, max) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}
function apiJson(value, status = 200) { return securityHeaders(Response.json(value, { status, headers: { "Cache-Control": "no-store" } })); }
function apiError(message, status) { return apiJson({ error: message }, status); }
function methodNotAllowed(allow) { return securityHeaders(new Response("Method not allowed", { status: 405, headers: { Allow: allow, "Cache-Control": "no-store" } })); }
function withSecurityHeaders(input) {
  const headers = input instanceof Headers ? input : new Headers(input);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "same-origin");
  headers.set("X-Frame-Options", "DENY");
  return headers;
}
function securityHeaders(response) { return new Response(response.body, { status: response.status, statusText: response.statusText, headers: withSecurityHeaders(response.headers) }); }
