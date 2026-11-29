import assert from "node:assert/strict";
import { test } from "node:test";
import { chatGPTSignInPath, chatGPTSignOutPath, getChatGPTUser, requireChatGPTUser, safeRelativeReturnPath } from "../src/sites-auth.js";

test("reads a Sites identity and safely decodes a marked full name", () => {
  const headers = new Headers({ "oai-authenticated-user-id": "acct-123", "oai-authenticated-user-email": "josh@example.test", "oai-authenticated-user-full-name": "Joshu%C3%A9%20Stebelski", "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8" });
  assert.deepEqual(getChatGPTUser(headers), { userId: "acct-123", email: "josh@example.test", fullName: "Joshué Stebelski", displayName: "Joshué Stebelski" });
});

test("rejects missing, malformed, control-character, and oversized identity claims", () => {
  assert.equal(getChatGPTUser(new Headers()), null);
  assert.equal(getChatGPTUser(new Headers({ "oai-authenticated-user-id": "acct-123", "oai-authenticated-user-email": " " })), null);
  assert.equal(getChatGPTUser({ get: name => ({ "oai-authenticated-user-id": "acct-123\nspoofed", "oai-authenticated-user-email": "josh@example.test" })[name] ?? null }), null);
  assert.equal(getChatGPTUser(new Headers({ "oai-authenticated-user-id": "x".repeat(513), "oai-authenticated-user-email": "josh@example.test" })), null);
  assert.equal(getChatGPTUser(new Headers({ "oai-authenticated-user-id": "acct-123", "oai-authenticated-user-email": "josh@example.test", "oai-authenticated-user-full-name": "%E0%A4%A", "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8" })).displayName, "josh@example.test");
});

test("unauthenticated page and API requests fail closed", async () => {
  const request = new Request("https://lockerroom-swap.jstebs.chatgpt.site/items?sort=new");
  const page = requireChatGPTUser(request);
  assert.equal(page.response.status, 302);
  assert.equal(new URL(page.response.headers.get("location")).pathname, "/signin-with-chatgpt");
  assert.equal(new URL(page.response.headers.get("location")).searchParams.get("return_to"), "/items?sort=new");
  assert.equal(page.response.headers.get("cache-control"), "no-store");
  const api = requireChatGPTUser(request, { api: true });
  assert.equal(api.response.status, 401);
  assert.deepEqual(await api.response.json(), { error: "Authentication required" });
});

test("return paths stay local and do not allow auth loops", () => {
  assert.equal(safeRelativeReturnPath("/listings?q=skates#top"), "/listings?q=skates#top");
  assert.equal(safeRelativeReturnPath("//evil.test"), "/");
  assert.equal(safeRelativeReturnPath("https://evil.test"), "/");
  assert.equal(safeRelativeReturnPath("/signin-with-chatgpt"), "/");
  assert.equal(safeRelativeReturnPath("/callback"), "/");
  assert.match(chatGPTSignInPath("/listings?q=skates"), /return_to=%2Flistings%3Fq%3Dskates/);
  assert.match(chatGPTSignOutPath("//evil.test"), /return_to=%2F$/);
});
