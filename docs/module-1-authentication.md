# Module 1 — Authentication & Users

## Scope

Implements the identity domain of the architecture document (§3, §11, §13, §15):
login, JWT access + rotating refresh tokens, password change and reset,
role-based access control, user administration and school settings/branding.

## Endpoints (`/api/v1`)

### Auth — public

| Method & path | Description |
| --- | --- |
| `POST /auth/login` | Email + password → `{ accessToken, expiresIn, user }`, refresh token as httpOnly cookie. Rate-limited: 5 attempts / 15 min per IP. |
| `POST /auth/refresh` | Rotates the refresh token (cookie) → new access token + new cookie. Reuse of a rotated token revokes the whole family (401). |
| `POST /auth/logout` | Revokes the refresh-token family of the presented cookie; clears the cookie. |
| `POST /auth/forgot-password` | Always returns 200. Creates a single-use 1-hour reset token; in dev the link is written to the API log (no email provider in Module 1). |
| `POST /auth/reset-password` | `{ token, password }` → resets the password, marks the token used, revokes all refresh tokens. |

### Auth — authenticated

| Method & path | Description |
| --- | --- |
| `GET /auth/me` | Current user from the access token. |
| `POST /auth/logout-all` | Revokes all refresh tokens for the user. |
| `POST /auth/change-password` | Verifies the current password, sets the new one, revokes all other sessions. |

### Users — `SUPER_ADMIN`, `ADMIN` only

| Method & path | Description |
| --- | --- |
| `POST /users` | Create a user (email, password, role, name, phone). Admins cannot create Super Admins. |
| `GET /users?page=&pageSize=&search=&role=&isActive=&sort=&order=` | Paginated list (max 100/page). Returns `{ data, meta: { total, page, pageSize } }`. |
| `GET /users/:id` | One user (404 if missing or deleted). |
| `PATCH /users/:id` | Edit name/phone/role/password (admin reset forces `mustChangePassword`), or toggle active via the dedicated paths. |
| `POST /users/:id/deactivate` | Sets `isActive=false`, revokes all sessions. Refuses self-deactivation and the last Super Admin. |
| `POST /users/:id/reactivate` | Sets `isActive=true`. |

### Settings

| Method & path | Description |
| --- | --- |
| `GET /settings/public` | Public branding: school name, currency, date format, timezone, current academic year. No auth needed (login page). |
| `GET /settings` | Full settings row (`SUPER_ADMIN`, `ADMIN`). |
| `PATCH /settings` | Update branding/locale (`SUPER_ADMIN`, `ADMIN`). |

### Health

| Method & path | Description |
| --- | --- |
| `GET /health/live` | Process liveness. |
| `GET /health/ready` | Database reachability. |

## Security model

- **Passwords:** Argon2id (`@node-rs/argon2`, prebuilt — no native build in Docker),
  min 10 chars with lower, upper, digit and special character. Hashes only.
- **Access token:** JWT, 15 min, `Authorization: Bearer …`, kept in memory on the
  client. Payload: `sub`, `email`, `role`, `firstName`, `lastName`.
- **Refresh token:** 64 random bytes; only the SHA-256 hash is stored, with
  `familyId`, `expiresAt`, `revokedAt`, `replacedById`. Rotated on every use.
  Presenting a revoked/rotated token revokes the entire family (theft response).
  Transport: httpOnly, `Secure` in production, `SameSite=Lax`, path-scoped to
  `/api/v1/auth`.
- **RBAC:** `JwtAuthGuard` is global (skips `@Public()` routes); `RolesGuard`
  enforces `@Roles(...)` per controller. Ownership scoping (Student/Parent
  row-level rules) arrives with the modules that own those rows.
- **Rate limiting:** global 300 req/min per IP; auth endpoints 5/15 min (login,
  forgot, reset) and 10/15 min (refresh). Per-account limiting is a documented
  follow-up (the global guard keys on IP; see Decisions).
- **Audit:** every auth and user-admin event is written to `audit_logs`
  (`LOGIN`, `LOGIN_FAILED`, `LOGOUT`, `PASSWORD_CHANGE`, `PASSWORD_RESET_*`,
  `USER_CREATED/UPDATED/DEACTIVATED/REACTIVATED`). Append-only; no API path
  updates or deletes audit rows.
- **Errors:** one shape everywhere — `{ statusCode, code, message, details?, requestId }`.
  No stack traces or SQL leak to clients.
- **Validation:** class-validator DTOs on every endpoint (`whitelist: true`,
  `forbidNonWhitelisted: true`), mirrored by the shared Zod schemas the web
  app uses for its forms.

## Business rules enforced

1. Deactivated users cannot log in; deactivation revokes all their sessions.
2. The last Super Admin cannot be deactivated; nobody can deactivate themselves.
3. Admins cannot create, edit or deactivate Super Admin accounts.
4. A password change or reset revokes all refresh tokens (re-login everywhere).
5. Reset tokens are single-use, 1-hour, hashed at rest; forgot-password never
   reveals whether an email exists.
6. No hard deletes: deactivation is a status change; history is preserved.

## Data

Migration `20261208000000_init_auth` creates: `users`, `refresh_tokens`,
`password_reset_tokens`, `academic_years`, `terms`, `grading_scales`,
`grade_bands`, `school_settings`, `audit_logs`. Seed (`prisma/seed.ts`, idempotent)
creates the Super Admin, the default grading scale (A+ 90–100 … F <40, pass 40%),
academic year 2026-27 (current, three terms) and the single settings row.

## Front end

- `/login`, `/forgot-password`, `/reset-password` (token from `?token=`).
- Post-login shell: collapsible sidebar (icons-only mode, mobile drawer),
  top bar with theme toggle, role-aware nav (Users visible to Super Admin/Admin).
- `/dashboard` — placeholder with honest empty states (real dashboard is Module 11).
- `/users` — admin user management: search, role/status filters, pagination,
  create / edit / deactivate / reactivate with two-step confirm.
- `/change-password` — forced when `mustChangePassword` is set.
- Light/dark mode via `next-themes` (persisted), responsive, labelled controls,
  visible focus rings, skip-to-content link.

## Tests

```bash
npm run test        # unit (mocked Prisma)
npm run test:e2e    # e2e (real Postgres, TEST_DATABASE_URL)
```

> **Verification status (8 Dec 2026, this environment) — fully verified.**
> API typecheck clean; unit tests 19/19; e2e tests 15/15; migration
> `20261208000000_init_auth` applied (10 tables); seed run (Super Admin,
> grading scale, year 2026-27, settings); `next build` (7 routes) and
> `nest build` both succeed; the built API boots from `dist/main.js` and
> serves `GET /health/live` (200), `GET /health/ready` (200), login as the
> seed admin (200 + access token) and Swagger (200). PostgreSQL 16 was
> installed locally for verification (`sms` role, `school_management` and
> `school_management_test` databases); Docker is not available in this
> environment, so `docker compose up` itself is still unverified here.
>
> **Sandbox note — Prisma engine download.** `prisma generate` fails here
> because Node's fetch through the egress proxy dies with `ECONNRESET`
> while `curl` to the same host works. Workaround (sandbox only; plain
> `npx prisma generate` works on a normal machine):
>
> ```bash
> COMMIT=c2990dca591cba766e3b7ef5d9e8a84796e47ab7  # engines version for Prisma 6.19.3
> DEST=~/.cache/prisma/master/$COMMIT/debian-openssl-3.0.x
> mkdir -p "$DEST"
> for f in query-engine schema-engine; do
>   curl -L -o /tmp/$f.gz "https://binaries.prisma.sh/all_commits/$COMMIT/debian-openssl-3.0.x/$f.gz"
>   gunzip -c /tmp/$f.gz > "$DEST/$f"; chmod +x "$DEST/$f"
> done
> curl -L -o /tmp/libquery_engine.so.node.gz "https://binaries.prisma.sh/all_commits/$COMMIT/debian-openssl-3.0.x/libquery_engine.so.node.gz"
> gunzip -c /tmp/libquery_engine.so.node.gz > "$DEST/libquery_engine-debian-openssl-3.0.x.so.node"
> # then generate/migrate with the engines pointed at the cached copies:
> PRISMA_GENERATE_SKIP_AUTOINSTALL=true \
> PRISMA_SCHEMA_ENGINE_BINARY="$DEST/schema-engine" \
> PRISMA_QUERY_ENGINE_LIBRARY="$DEST/libquery_engine-debian-openssl-3.0.x.so.node" \
> PRISMA_QUERY_ENGINE_BINARY="$DEST/query-engine" \
> npx prisma generate
> ```
>
> `PRISMA_GENERATE_SKIP_AUTOINSTALL=true` matters: without it, `generate`
> re-installs `@prisma/client`/`prisma` and wipes any engine files placed
> inside `node_modules` — keep the cached engines outside `node_modules`.
>
> **Bugs found and fixed while verifying (8 Dec 2026).**
>
> 1. `users.service.ts`: `PublicUserRow` was `Omit<User, 'passwordHash'>`
>    but `publicUserSelect` omits `deletedAt`/`deletedById`/`createdById` too
>    (6 type errors). Now `Prisma.UserGetPayload<{ select: typeof
>    publicUserSelect }>` so the type stays in sync with the select.
> 2. `auth.module.ts`: `JwtModule` was scoped to `AuthModule`, but
>    `JwtAuthGuard` is a global `APP_GUARD` in `AppModule`, so the app
>    failed to boot in tests ("Nest can't resolve dependencies of the
>    JwtAuthGuard"). `JwtModule` is now `global: true` and exported.
> 3. `test/auth.e2e-spec.ts`: `{ type: 2 }` is not a valid `@node-rs/argon2`
>    v2 option (now `{ algorithm: Algorithm.Argon2id }`); the `http` test
>    agent type changed to `ReturnType<typeof request>` (supertest version
>    mismatch); tagged template in an optional chain
>    (`prisma?.$executeRaw\`\``) replaced with an `if (prisma)` guard;
>    `jest-e2e.json` moduleNameMapper for `@sms/shared` was one level short
>    (`../../` → `../../../`); the cookie assertion checked `HttpOnly` on
>    the split `name=value` string instead of the raw `Set-Cookie` header.
> 4. Rate limiting vs the suite: the auth suite makes ~12 logins from one
>    IP against the production limit of 5/15 min, so it got 429s.
>    `THROTTLE_ENABLED=false` (new config, default `true`) disables
>    throttling via `skipIf` for that suite only. The limit itself is
>    covered by the new `rate-limit.e2e-spec.ts` (5 logins → 401, 6th →
>    429; other routes unaffected). Note: `overrideGuard(ThrottlerGuard)`
>    does NOT work for this — `APP_GUARD` providers are registered under
>    the `APP_GUARD` token, not the guard class, so the override silently
>    does nothing.
> 5. The test apps never registered `cookie-parser` (only `main.ts` did),
>    so `req.cookies` was empty: every refresh looked like a missing token
>    (401) and logout was a no-op. Both e2e specs now call
>    `app.use(cookieParser())`, mirroring `main.ts`.
> 6. `nest build` emitted `dist/apps/api/src/main.js` while `start` and the
>    Dockerfile expect `dist/main.js` — the build "succeeded" but the app
>    could not boot from it. Cause: `@sms/shared` had no build and its
>    `main` pointed at TypeScript source, so `tsc` compiled it into the
>    API's dist tree. Fixed by building `@sms/shared` to CommonJS `dist`
>    (`packages/shared`: `main`/`types`/`exports` → `dist/`, `build`
>    script, CJS tsconfig) and resolving it as a real workspace package in
>    the API (tsconfig `paths` entry removed). `prebuild`/`predev`/
>    `pretest`/`pretypecheck` hooks build shared first; root `build`
>    builds shared before the apps.
> 7. `npm run prisma:seed` failed from the repo root (`tsx: not found` —
>    `tsx` lives in the API workspace). Now routed through the API
>    workspace (`seed` script in `apps/api/package.json`).

| Suite | Covers |
| --- | --- |
| `auth.service.spec.ts` | Login failures (unknown email, wrong password, deactivated), forgot-password enumeration safety, reset-token validation |
| `refresh-token.service.spec.ts` | Rotation links replacement, reuse revokes the whole family, expired token rejected, only hashes stored |
| `users.service.spec.ts` | Admin cannot create/manage Super Admins, last Super Admin protection, self-deactivation refusal, non-admin denial |
| `auth.e2e-spec.ts` | Full flows: login + cookie, 401s, RBAC 403, user creation + login, rotation + reuse (family revoked), deactivation blocks login, last-admin 400, password change invalidates sessions, forgot/reset single-use, logout revokes, public settings |
| `rate-limit.e2e-spec.ts` | Login limit enforced (5×401 then 429); other routes unaffected when the login limit is exhausted |

## Decisions (where the architecture doc was ambiguous)

1. **Refresh-token hashing:** SHA-256 of the raw token (tokens are 512-bit random;
   Argon2 is for passwords). Only hashes are stored, per the schema note.
2. **PasswordResetToken table:** added — the schema lists RefreshToken only, but
   the forgot/reset flow needs a stored, hashed, expirable token.
3. **Per-account rate limiting:** the architecture asks for 5 attempts / 15 min
   *per account + IP*. The shipped guard keys on IP (Throttler default). A
   per-account tracker needs a custom throttler key (account + IP) backed by
   Redis; it is queued for the hardening pass, not silently claimed.
4. **Breached-password check:** architecture §15 asks for it on set/reset. No
   external lookup is wired in Module 1 (it needs a network service); the
   password policy is enforced and the check is listed in the deployment
   checklist below.
5. **Email sending:** no provider in Module 1. The reset link is logged
   (`[DEV ONLY]`) in non-production; production wires the same token into the
   notification/email provider (notifications module).
6. **CSRF:** the refresh cookie is `SameSite=Lax` and path-scoped to
   `/api/v1/auth`, and state-changing calls also carry the bearer access token.
   A double-submit CSRF token for cookie-only calls is queued with the
   notification/email work, per the architecture note.
7. **Argon2 implementation:** `@node-rs/argon2` (Rust, prebuilt binaries)
   instead of the `argon2` native addon, so Docker builds need no compiler
   toolchain. Same algorithm (Argon2id), same parameters.
8. **Currency default:** seed uses `USD` (architecture leaves currency to
   Settings); change it in Settings or via `SEED_CURRENCY` before first boot.
9. **Prisma in production deps:** `prisma` is a runtime dependency of the API
   so `prisma migrate deploy` can run inside the api container on boot.
10. **Migration scope:** Module 1 migrates identity + organisation + audit only.
    The remaining 47 tables arrive with their modules, one migration each.

## Deployment checklist (before production)

- [ ] Set strong `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` (64 random bytes),
      `POSTGRES_PASSWORD`, and `SEED_ADMIN_PASSWORD`.
- [ ] Change the seed admin password after first login.
- [ ] Put the API behind HTTPS (Caddy/Nginx) with HSTS; `Secure` cookies
      are already enabled when `NODE_ENV=production`.
- [ ] Wire an email provider for password resets (replace the dev log line).
- [ ] Enable the breached-password check and per-account rate limiting.
- [ ] Gate or disable Swagger (`SWAGGER_ENABLED=true` only when needed).
- [ ] Set the school name, currency and timezone in Settings.
