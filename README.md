# LockerRoom Swap authentication source

This repository currently contains only the Sites authentication adapter and its tests. The LockerRoom Swap Site already has a private, owner-only ChatGPT sign-in policy configured. Its Site auth client is provisioned; no provider credentials or environment variables are needed in this source.

## Use in server routes

Import `requireChatGPTUser` from `src/sites-auth.js` and call it before any listing, message, profile, or image operation. For page handlers, return `result.response` when present; for API handlers pass `{ api: true }` and return its 401 response. Use `result.user.userId` as the account key and apply ownership checks to every record. Do not use email as a record key.

The identity headers are trusted only behind the ChatGPT Sites authentication edge. Do not expose an unprotected Worker or reuse this adapter on Vercel or another host without an independently verified authentication layer. Never accept a user ID supplied in JSON, query parameters, or ordinary browser form fields.

The Sites policy is owner-only while the app is being built. Inviting additional external users or changing the audience is a separate Sites access decision. No production deployment or access-policy change is included in this source patch.

## Verify

Run `npm test` with Node.js 20 or newer. The tests cover authenticated and unauthenticated requests, missing and malformed claims, API denial, and safe sign-in return paths.
