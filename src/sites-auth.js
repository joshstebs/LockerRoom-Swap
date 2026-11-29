const USER_ID_HEADER = "oai-authenticated-user-id";
const USER_EMAIL_HEADER = "oai-authenticated-user-email";
const USER_FULL_NAME_HEADER = "oai-authenticated-user-full-name";
const USER_FULL_NAME_ENCODING_HEADER = "oai-authenticated-user-full-name-encoding";
const PERCENT_ENCODED_UTF8 = "percent-encoded-utf-8";
const AUTH_PATHS = new Set(["/signin-with-chatgpt", "/signout-with-chatgpt", "/callback"]);
const MAX_CLAIM_LENGTH = 512;

export function getChatGPTUser(headers) {
  if (!headers || typeof headers.get !== "function") return null;
  const userId = cleanClaim(headers.get(USER_ID_HEADER));
  const email = cleanClaim(headers.get(USER_EMAIL_HEADER));
  if (!userId || !email) return null;
  const encodedName = cleanClaim(headers.get(USER_FULL_NAME_HEADER));
  const fullName = encodedName && headers.get(USER_FULL_NAME_ENCODING_HEADER) === PERCENT_ENCODED_UTF8
    ? safeDecodeURIComponent(encodedName)
    : null;
  return { userId, email, fullName, displayName: fullName || email };
}

export function requireChatGPTUser(request, { api = false } = {}) {
  const user = getChatGPTUser(request?.headers);
  if (user) return { user, response: null };
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (api) return { user: null, response: securityHeaders(Response.json({ error: "Authentication required" }, { status: 401, headers })) };
  const url = new URL(request.url);
  const returnTo = safeRelativeReturnPath(`${url.pathname}${url.search}`);
  const destination = new URL(`/signin-with-chatgpt?return_to=${encodeURIComponent(returnTo)}`, request.url);
  return { user: null, response: securityHeaders(new Response(null, { status: 302, headers: { ...headers, Location: destination } })) };
}

export function chatGPTSignInPath(returnTo = "/") {
  return `/signin-with-chatgpt?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

export function chatGPTSignOutPath(returnTo = "/") {
  return `/signout-with-chatgpt?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

export function safeRelativeReturnPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "/";
  try {
    const url = new URL(value, "https://lockerroom.invalid");
    if (url.origin !== "https://lockerroom.invalid" || AUTH_PATHS.has(url.pathname)) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

function cleanClaim(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > MAX_CLAIM_LENGTH || /[\u0000-\u001f\u007f]/.test(normalized)) return null;
  return normalized;
}
function safeDecodeURIComponent(value) {
  try { return decodeURIComponent(value); } catch { return null; }
}
function securityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "same-origin");
  headers.set("X-Frame-Options", "DENY");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
