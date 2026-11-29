# LockerRoom Swap

A private community board for passing along youth sports gear. This repository now contains the initial application source: mobile-friendly listings, filters, owner-scoped listing management, and one request per user per listing. It uses ChatGPT Sites authentication and Cloudflare D1; it has no third-party API calls or paid services.

## Current Sites state

The existing LockerRoom Swap Site has its ChatGPT auth client and a custom owner-only access policy. The Site has no published version yet. The app source is being prepared for review; it has not been deployed, and no D1 migration has been applied to a live database. While the Site remains owner-only, only the owner can sign in. Do not change the access audience or invite families until moderation, safe-contact, and privacy decisions are complete.

## Local verification

Run `npm run verify` with Node.js 20 or newer. Tests cover login gating, request validation, cross-origin writes, body-size caps, parameterized filtering, listing ownership, duplicate trade requests, request decisions, and accepted-trade chat access.

The Worker expects Cloudflare bindings named `DB` (D1) and `ASSETS` (static site assets). Apply `migrations/0001_init.sql` and then `migrations/0002_accepted_trade_messages.sql` only to an isolated local D1 database during local development. Production binding setup and migrations require a separate release step.

## Safety and account boundaries

- Sites inject the authenticated account ID and email into server request headers. The adapter trusts those values only behind the ChatGPT Sites authentication edge; do not expose the Worker through another host or direct unprotected route.
- Every listing mutation is scoped to the authenticated owner ID. Every trade decision is scoped to a listing owned by the current user.
- The UI asks for a broad city or region. Do not collect a child’s name, school, phone number, or home address.
- Listing text is rendered with `textContent`; no user image upload or external image URL is accepted.
- Accepted trade requests unlock a private in-app conversation for the requester and listing owner. Messages reject obvious email addresses, North American phone numbers, and social handles, but this is not a complete PII filter; users should still avoid sharing sensitive details. The app does not expose account contact details or claim that a trade or payment was completed.
