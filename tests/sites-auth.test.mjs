import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatGPTSignInPath,
  chatGPTSignOutPath,
  getChatGPTUser,
  requireChatGPTUser,
  safeRelativeReturnPath,
} from "../src/sites-auth.js";

test("reads the Sites identity and decodes the full name only when marked", () => {
  const headers = new Headers({
    "oai-authenticated-user-id": "acct-123",
    "oai-authenticated-user-email": "josh@example.test",
    "oai-authenticated-user-full-name": "Joshu%C3%A9%20Stebelski",
    "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
  });
  assert.deepEqual(getChatGPTUser(headers), {
    userId: "acct-123",
    email: "josh@example.test",
    fullName: "Joshué Stebelski",
    displayName: "Joshué Stebelski",
  });
});

test("rejects missing, control-character, and oversized identity claims", () => {
  assert.equal(getChatGPTUser(new Headers()), null);
  assert.equal(getChatGPTUser(new Headers({
    "oai-authenticated-user-id": "acct-123",
    "oai-authenticated-user-email": "   ",
  })), null);
  assert.equal(getChatGPTUser({ get: name => ({
    "oai-authenticated-user-id": "acct-123\nspoofed",
    "oai-authenticated-user-email": "josh@example.test",
  })[name] ?? null }), null);
  assert.equal(getChatGPTUser(new Headers({
    "oai-authenticated-user-id": "x".repeat(513),
    "oai-authenticated-user-email": "josh@example.test",
  })), null);
});

test("unauthenticated pages redirect through Sites and APIs return 401", async () => {
  const request = new Request("https://lockerroom-swap.jstebs.chatgpt.site/listings?team=hawks");
  const page = requireChatGPTUser(request);
  assert.equal(page.response.status, 302);
  assert.equal(new URL(page.response.headers.get("location")).pathname, "/signin-with-chatgpt");
  assert.equal(new URL(page.response.headers.get("location")).searchParams.get("return_to"), "/listings?team=hawks");
  assert.equal(page.response.headers.get("cache-control"), "no-store");

  const api = requireChatGPTUser(request, { api: true });
  assert.equal(api.response.status, 401);
  assert.equal(api.response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await api.response.json(), { error: "Authentication required" });
});

test("keeps return paths local and avoids auth redirect loops", () => {
  assert.equal(safeRelativeReturnPath("/listings?sort=new#top"), "/listings?sort=new#top");
  assert.equal(safeRelativeReturnPath("//evil.example"), "/");
  assert.equal(safeRelativeReturnPath("https://evil.example"), "/");
  assert.equal(safeRelativeReturnPath("/signin-with-chatgpt"), "/");
  assert.equal(safeRelativeReturnPath("/callback?token=unsafe"), "/");
  assert.equal(chatGPTSignInPath("/listings?team=hawks"), "/signin-with-chatgpt?return_to=%2Flistings%3Fteam%3Dhawks");
  assert.equal(chatGPTSignInPath("//evil.example"), "/signin-with-chatgpt?return_to=%2F");
  assert.equal(chatGPTSignOutPath("/"), "/signout-with-chatgpt?return_to=%2F");
});

test("lets authenticated requests continue with stable account ID", () => {
  const request = new Request("https://lockerroom-swap.jstebs.chatgpt.site/api/listings", {
    headers: {
      "oai-authenticated-user-id": "acct-123",
      "oai-authenticated-user-email": "josh@example.test",
    },
  });
  const result = requireChatGPTUser(request, { api: true });
  assert.equal(result.response, null);
  assert.equal(result.user.userId, "acct-123");
});
