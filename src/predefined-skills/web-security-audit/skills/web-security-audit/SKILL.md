---
name: web-security-audit
description: >
    Structured, authorized web application security audit and vulnerability
    remediation workflow covering OWASP Top 10, headers/TLS/CORS/cookies, auth
    and access control, dependencies, secrets exposure, and safe non-destructive
    verification. Use when auditing a website, API, or web app you own or are
    authorized to assess.
license: MIT
---

# Web Security Audit

Defensive, authorized vulnerability assessment workflow for web applications and APIs. Pairs with `cloudflare-security-audit` when deep source-level threat modeling is needed.

## Guardrails

- **Authorization first:** Only assess codebases, staging environments, or live hosts the user owns or has explicit permission to test.
- **Non-destructive only:** Never run destructive probes, denial-of-service loads, credential stuffing, or exploit payloads against live targets.
- **Evidence-driven:** Cite exact `file:line`, config keys, or response headers for every finding.

## Phase 1: Scope & Surface Inventory

Map the application's entry points before checking individual vulnerabilities:

- Routes, REST/GraphQL/RPC endpoints, and background webhooks
- Authentication and session mechanisms (cookies, JWTs, OAuth, API keys, password reset)
- Authorization boundaries (roles, tenant isolation, ownership checks)
- User-controlled inputs (query/body/headers, file uploads, URL fetches, template rendering)
- Deployment surface (reverse proxy, CORS, CSP, TLS, env/secret handling, rate limits)

## Phase 2: Code & Configuration Audit (OWASP Top 10)

Batch independent searches/reads across each category:

1. **Access Control (Broken Access Control / IDOR)**
    - Every mutating or private endpoint enforces server-side auth and resource ownership/tenant checks.
    - No client-supplied role/user ID trusted without server verification.
2. **Auth & Session Security**
    - Strong password hashing (`argon2`/`scrypt`/`bcrypt`), constant-time token comparison.
    - Cookies use `HttpOnly`, `Secure`, and appropriate `SameSite`.
    - JWTs validate signature, algorithm allowlist, `iss`/`aud`/`exp`; no hardcoded secrets.
    - Rate limiting and lockout on login, OTP, and password-reset flows.
3. **Injection & Unsafe Parsing**
    - Parameterized queries / ORM bindings everywhere — no string-interpolated SQL/NoSQL.
    - No `exec`/`eval`/`new Function`/shell interpolation with untrusted input.
    - Safe deserialization, strict schema validation (e.g. Zod/Pydantic) at boundaries.
4. **XSS, CSRF & Client-Side Security**
    - No unsafe HTML sinks (`dangerouslySetInnerHTML`, `innerHTML`, `v-html`) with unescaped input.
    - State-changing cookie-authenticated requests enforce CSRF protection and `SameSite`.
    - Content-Security-Policy (CSP) avoids broad `unsafe-inline` / wildcard script sources.
5. **SSRF, Path Traversal & Uploads**
    - Outbound URL fetches validate scheme, allowlist hosts, and block private/metadata IP ranges.
    - File paths are normalized and confined inside an expected base directory.
    - Uploads validate size, extension/MIME type, randomize filenames, and store outside executable web roots.
6. **Security Headers, TLS & CORS**
    - Check live headers read-only (e.g. `curl -sI https://<authorized-host>`): `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options` / `frame-ancestors`.
    - No `Access-Control-Allow-Origin: *` combined with `Access-Control-Allow-Credentials: true`; avoid reflecting arbitrary `Origin` headers.
7. **Secrets, Dependencies & Exposure**
    - Run ecosystem checks when available (`npm audit`, `pnpm audit`, `pip-audit`, `gitleaks`, `semgrep`).
    - Verify `.env`, source maps, debug endpoints, admin panels, and stack traces are not exposed in production.

## Phase 3: Prioritize & Report

Produce a concise, prioritized table ordered by severity (`Critical` → `High` → `Medium` → `Low` → `Info`):

- **Severity & Category** (e.g. `High — Broken Access Control`)
- **Location** (`file:line`, endpoint, or response header)
- **Evidence** (exact snippet or header value observed)
- **Impact** (what could go wrong realistically)
- **Remediation** (minimal, concrete fix)

Separate confirmed issues from theoretical hardening suggestions.

## Phase 4: Fix & Verify

- Apply minimal root-cause fixes for approved items (one issue at a time or clean logical batch).
- Add a focused regression test per security fix (e.g. unauthorized request returns `401`/`403`, malformed path rejected, missing header asserted).
- Re-run tests, dependency audit, and read-only header verification to confirm the fix without regressions.
