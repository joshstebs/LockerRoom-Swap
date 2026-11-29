const USER_ID_HEADER = "oai-authenticated-user-id";
const USER_EMAIL_HEADER = "oai-authenticated-user-email";
const USER_FULL_NAME_HEADER = "oai-authenticated-user-full-name";
const USER_FULL_NAME_ENCODING_HEADER = "oai-authenticated-user-full-name-encoding";
const PERCENT_ENCODED_UTF8 = "percent-encoded-utf-8";
const SIGN_IN_PATH = "/signin-with-chatgpt";
const SIGN_OUT_PATH = "/signout-with-chatgpt";
const CALLBACK_PATH = "/callback";
const MAX_CLAIM_LENGTH = 512;

/** Read identity claims injected by the authenticated ChatGPT Sites edge. */
export function getChatGPTUser(headers) {
  if (!headers || typeof headers.get !== "function") return null;

  const userId = cleanClaim(headers.get(USER_ID_HEADER));
  const email = cleanClaim(headers.get(USER_EMAIL_HEADER));
  if (!userId || !email) return null;

  const encodedName = cleanClaim(headers.get(USER_FULL_NAME_HEADER));
  const fullName =
    encodedName && headers.get(USER_FULL_NAME_ENCODING_HEADER) === PERCENT_ENCODED_UTF8
      ? safeDecodeURIComponent(encodedName)
      : null;

  return { userId, email, fullName, displayName: fullName || email };
}

/**
 * Return a 401 for APIs or redirect pages to the Sites sign-in flow.
 * Call this at every server endpoint that reads or mutates account data.
 */
export function requireChatGPTUser(request, { api = false } = {}) {
  const user = getChatGPTUser(request?.headers);
  if (user) return { user, response: null };

  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (api) {
    return {
      user: null,
      response: Response.json({ error: "Authentication required" }, { status: 401, headers }),
    };
  }

  const returnTo = new URL(request.url).pathname + new URL(request.url).search;
  const destination = new URL(chatGPTSignInPath(returnTo), request.url);
  return {
    user: null,
    response: new Response(null, { status: 302, headers: { ...headers, Location: destination } }),
  };
}

export function chatGPTSignInPath(returnTo = "/") {
  return `/signin-with-chatgpt?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

export function chatGPTSignOutPath(returnTo = "/") {
  return `/signout-with-chatgpt?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

export function safeRelativeReturnPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "/";

  let url;
  try {
    url = new URL(value, "https://lockerroom.invalid");
  } catch {
    return "/";
  }
  if (url.origin !== "https://lockerroom.invalid") return "/";
  if ([SIGN_IN_PATH, SIGN_OUT_PATH, CALLBACK_PATH].includes(url.pathname)) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}

function cleanClaim(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > MAX_CLAIM_LENGTH || /[\u0000-\u001f\u007f]/.test(normalized)) return null;
  return normalized;
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
