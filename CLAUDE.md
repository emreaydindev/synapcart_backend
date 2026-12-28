# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

SynapCart backend: a TypeScript **Cloudflare Worker** (Hono) on **D1**. It is the API for an AI shopping assistant and handles:
- auth;
- chat sessions with the shopping agent (Gemini plus SerpAPI Google Shopping);
- favorites and user profiles;
- the free/Premium plan and daily quota;
- Google Play **and** App Store subscription billing;
- FCM price alerts (Android and iOS);
- AI product comparison;
- email verification, password-reset and account-deletion email (Resend HTTP API; the Cloudflare Email Service binding is a fallback for Workers Paid).

Its clients are the mobile apps (`synapcart_mobile`: a shared KMP module plus Android Compose and iOS SwiftUI apps) and the Next.js web portal (`synapcart_web`). All three repos are submodules of the `synapcart` umbrella repo. Production is `https://api.synapcart.emreaydin.dev`; staging is `https://staging-api.synapcart.emreaydin.dev`.

Until v2 this was a FastAPI/LangGraph/Postgres service on Render. The HTTP contract was kept identical during the port, so look in git history for the Python original.

## Commands

```bash
npm install                       # .npmrc sets legacy-peer-deps (vitest-plugin peer range)
npm run dev -- --port 8001        # wrangler dev; needs .dev.vars (copy .dev.vars.example)
npm run db:migrate:local          # apply migrations/ to the local D1
npm test                          # vitest in workerd (@cloudflare/vitest-plugin)
npx vitest run test/chat.test.ts -t "streams"   # single test
npm run typecheck
npm run deploy:staging / deploy:prod            # prod uses --env="" (top-level env)
npx wrangler d1 migrations create DB <name>     # new migration
```

Port **8001** is the local convention; the apps' debug builds and the web portal expect it.

## Layout

- **`src/index.ts`** exports `fetch` (the Hono `app`) and `scheduled`, an hourly Cron Trigger (06:00–17:00 UTC). Only production has it: Workers Free allows 5 cron triggers per account, so staging runs none. The 06:00 run calls `refreshAppleSubscriptions`; the others call `runPriceCheck`. Each run handles `JOB_BATCH_SIZE` rows (default 15), because Workers Free allows 50 subrequests per invocation; raise it on Workers Paid.
- **`src/app.ts`** handles CORS (only `CORS_ORIGINS`; no credentials) and error mapping, mounts the routers under `/api/v1`, and serves `/api/v1/health`.
- **`src/config.ts`**: `settings(env)` parses vars once per env object; its defaults are the production values. **`src/env.ts`** types the bindings.
- **`src/context.ts`**
  - `requireUser` sets `c.var.user`, and `requirePremium` follows it.
  - `requireVerifiedEmail` guards the agent and stream routes, before the consent check. Compare is Premium only, and Premium accounts need no verification.
  - `requireAiConsent` guards every route that calls Gemini or SerpAPI for a user (agent, stream, compare). Put it on any new one.
  - `rateLimit(binding, scope)` uses the Workers Rate Limiting bindings. It is keyed by user id or client IP and is a no-op when `ENV=test` or the binding is absent.
- **`src/routes/*`**: `auth`, `user` (`/user/me`…), `chat` (sessions, messages, agent, `stream`, compare, reports), `favorites`, `billing` (google verify/rtdn, apple verify/notifications).
- **`src/services/*`**
  - `agent.ts` is the state machine.
  - `gemini.ts` holds the REST calls and prompts.
  - `search.ts` covers SerpAPI and the Cache API.
  - `plan.ts` holds the limits and quota.
  - `chat.ts` covers history and saving messages.
  - `email.ts` holds the templates and sends through Resend (`RESEND_API_KEY`), else the `SEND_EMAIL` binding, else logs.
  - `google.ts` mints service-account tokens with `jose`.
  - `push.ts` sends FCM v1.
  - `playBilling.ts` and `appleBilling.ts` handle store billing.
  - `profile.ts` builds the `/user/me` response.
- **`src/lib/*`**
  - `validation.ts` holds the zod schemas and turns validation errors into a single readable `detail`.
  - `errors.ts` defines `ApiError`, rendered as `{detail, code?}`.
  - `password.ts` implements PBKDF2.
  - `security.ts` handles JWTs and link builders.
  - `i18n.ts` picks the request language and translates server messages.
  - `crypto.ts` and `time.ts` are helpers.
- **`src/db.ts`** holds the row types and user helpers. Queries are plain D1 prepared statements, with no ORM.
- **`migrations/`** is the D1 schema and the source of truth. D1 enforces foreign keys, and user deletion cascades to every child table. Timestamps are ISO-8601 UTC strings from `nowIso()`.

## Behaviour that clients depend on

- **Error bodies**
  - Every error is `{"detail": "<string>"}`, and validation errors are 422 with one readable `detail`.
  - A zod `custom` issue message becomes the `detail` verbatim; other issues become `Geçersiz alan: <field>`.
  - Plan errors are 402 with `code` `quota_exceeded`, `premium_required` or `history_locked`; the apps open the paywall on these. Rate-limit errors are 429 `rate_limited`.
  - Without AI consent the AI routes return 403 `ai_consent_required`; the apps show their consent screen on it. An unverified free account gets 403 `email_unverified`.
  - More than `priceAlerts` (10) active alerts is 409 `alert_limit`.
- **Languages:** the first tag of `Accept-Language` decides the language of `detail`: Turkish for `tr` or no header, English otherwise. Messages are written in Turkish in the code and translated in `lib/i18n.ts`; **a new message needs an entry there** (a test checks this).
- **Email verification**
  - `POST /auth/register` (optional `language`) sends a link that is valid for 48 hours. `/user/me` returns `needs_email_verification`.
  - `POST /user/me/verify-email` sends it again: 204, silently skipped within 2 minutes, 502 when the email can't be sent.
  - `POST /auth/verify-email {token}` confirms it. Repeating it is fine; an invalid or expired token is 400.
  - `REQUIRE_EMAIL_VERIFICATION="false"` switches the requirement off, for example when the email service is down. Accounts older than migration 0003 count as verified.
- **App config:** `GET /app-config` returns `min_version` and `store_url` per platform (`MIN_IOS_VERSION`, `MIN_ANDROID_VERSION`). Older apps show only an "update" screen, so raise these only when an old version can't work any more. The iOS `store_url` is null until `APPLE_APP_ID` is set.
- **AI consent:** `users.ai_consent_at` is the time the user agreed, or NULL. `/user/me` returns it as the boolean `ai_consent`, and `PATCH /user/me {ai_consent}` agrees or withdraws.
- **Answer reports:** `POST /chat/reports {source, reason, comment, answer}` copies the answer into `answer_reports`. There is no admin page; list the open ones with
  `npx wrangler d1 execute DB --env staging --remote --command "SELECT id, created_at, source, reason, comment, answer FROM answer_reports WHERE status = 'open' ORDER BY id"` (production: `--env=""`), then set `status = 'closed'`.
- **Auth**
  - The JWT is HS256. `sub` is the user's **email**, `tv` is `token_version`, and tokens last 7 days.
  - Bumping `token_version` (password reset or change) revokes every token.
  - Emails are lowercased and compared case-insensitively (`COLLATE NOCASE`).
  - Password rules: 8–72 bytes, letters and digits.
  - Passwords are hashed with PBKDF2-SHA256 at `PASSWORD_ITERATIONS` (10k–100k, default 100k; `wrangler.jsonc` sets 25k to fit the Workers Free 10 ms CPU limit) in the format `pbkdf2_sha256$iter$salt$hash`. Login rehashes when the stored count differs from the setting.
  - `/auth/token` is a form login, disabled in prod.
- **Reset, deletion and verification links**
  - Tokens are stored as SHA-256 hashes.
  - There is a 2-minute per-account cooldown.
  - The same message is returned for unknown emails and for send failures.
  - Links are `{APP_FRONTEND_URL}/reset-password?token=…` `/delete-account?token=…` and `/verify-email?token=…`, under `/en` for users whose language isn't Turkish. Emails follow the same rule.
- **Agent:** see `services/agent.ts`.
  - **Flow:** router (`classifyMessage`: shopping, restricted or other), then searcher (`extractSearchQuery` → `searchProducts`, top `maxProducts`), then analyst. When there are no products, the analyst is skipped. Otherwise the route ends in a localized refusal.
  - **Restricted products:** alcohol, tobacco and vapes, weapons and sexual products are refused by the router and filtered from every search by `lib/restricted.ts`. The Play age rating answers depend on this; change both together.
  - **SSE events:** `routing` → `searching` → `thinking` (+`products`) → `completed` (+`analysis`, `products`). A refusal ends with `out_of_scope` (+`analysis`) and a failure with `error` (+`analysis`). Only final events carry `analysis`, and the apps parse these field names.
  - **History:** the last 6 messages are loaded *before* the new question is saved.
  - **Disconnects:** if the client leaves mid-stream, `waitUntil` lets the agent finish and save the answer.
  - **Saved data:** assistant messages store `products` as JSON. The session title comes from the first question.
  - **Tests:** they spy on `defaultDeps`.
- **Quota** (`plan.ts`)
  - Free: 5 messages/day, 3 products, flash-lite, the 10 newest sessions. Premium: 100/day, 8 products, `PREMIUM_ANALYST_MODEL`, unlimited history.
  - Premium counts only while `plan_expires_at` is in the future (NULL = manual grant).
  - Ownership, then the lock, are checked before `takeMessage`, so a 404 or a locked session costs nothing. `takeMessage` checks and counts in one SQL statement, so parallel requests can't exceed the limit, and `refundMessage` gives the message back when the agent fails.
  - These numbers are mirrored in `synapcart_web/lib/site.ts`, the Android strings and the iOS String Catalog.
- **Billing**
  - `plan_source` is `google` or `apple`. An inactive subscription from one store never downgrades active premium from the other.
  - `POST /billing/google/verify` uses `subscriptionsv2`. It returns 409 if `obfuscatedExternalAccountId` or the stored token belongs to another existing user; a purchase bound to a deleted account can be claimed again. RTDN is `?token=PLAY_RTDN_TOKEN`.
  - `POST /billing/apple/verify {signed_transaction}` (StoreKit 2 `jwsRepresentation`):
    - `verifySignedData` checks the x5c chain to the pinned Apple Root CA G3 fingerprint, the Apple marker OIDs on the intermediate and leaf, cert validity at `signedDate`, and the ES256 signature (`node:crypto` X509Certificate plus `jose`).
    - It then checks bundle, product and environment. Production accepts Sandbox transactions too, because App Review buys in the sandbox with the production build. The side effect is that TestFlight testers get Premium on production for free.
    - `appAccountToken` must be the user id or belong to a deleted account, and an `originalTransactionId` owned by another user returns 409.
  - `POST /billing/apple/notifications` handles App Store Server Notifications V2. Refunds and revokes downgrade the plan; renewals update the expiry. An unknown transaction is acknowledged with 200.
  - With `APPLE_ISSUER_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` set, verify prefers the App Store Server API's latest status, and the cron refreshes lapsed Apple subscriptions.
  - Tests swap `appleTrust.rootFingerprints` for the chain in `test/fixtures/apple`.
- **Price alerts:** `PATCH /favorites/{id}` (premium) sets `target_price`, at most 10 per user, and `null` removes the alert. Device tokens are FCM tokens for both platforms (`platform` is `android` or `ios`). The cron checks each alert about once a day (`last_checked_at` older than 20 h), re-searches by title, matches by link or by store+title, and notifies once per drop. Dead tokens are deleted.
- **Favorites:** `(user_id, link)` is unique, and POST is idempotent (an existing favorite returns 200). `price` may be a string such as `"1.299,50"`. `DELETE /favorites/by-link?link=` is supported. Responses use `added_at`.

## Conventions

- `detail` messages and prompts are written in **Turkish**, with English for messages in `lib/i18n.ts`. Emails exist in both. Agent replies, refusals and push copy are localized by `user.language` (`localized()`).
- Never log message content, tokens or secrets.
- Outbound calls use global `fetch` with `AbortSignal.timeout`, which is how the tests mock them (`mockFetch`).
- The test suite starts each test with empty tables (`test/setup.ts`). The search cache is disabled in `ENV=test`.
