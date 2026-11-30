# CoachingDesk architecture

CoachingDesk is a multi-tenant SaaS product for coaching institutes in India. One deployment serves many institutes. Each institute’s data stays separate from every other institute.

This note records the approved foundation. It is not a feature list.

## Technology stack

| Layer | Choice |
| --- | --- |
| Web app | React, TypeScript, Tailwind CSS, Vite |
| API | Python, FastAPI |
| Database | PostgreSQL (Supabase Postgres) |
| Authentication | Supabase Authentication |
| AI (later) | Gemini API, server-side only |

The repository is one project with two apps:

- `apps/web` — the browser app
- `apps/api` — the FastAPI service

## Request flow

The browser talks to Supabase only to sign in and keep a session. Every institute record goes through the API.

```text
Browser (React)
  |  sign-in / session          business API
  |                             Authorization: Bearer <access token>
  |                             institute id for this request
  v                             v
Supabase Auth                   FastAPI
                                  |  verify the JWT (JWKS)
                                  |  confirm membership and role
                                  |  set the institute for this transaction
                                  v
                                PostgreSQL
                                  row-level security on every tenant table
```

1. The user signs in with Supabase Auth. The web app stores the session.
2. Each API call sends the Supabase access token and exactly one institute id.
3. The API verifies the token using Supabase’s public JWKS endpoint. Older projects that still use a shared JWT secret can set `SUPABASE_JWT_SECRET`.
4. The API loads the user’s membership in that institute. A missing or unauthorized institute is rejected.
5. The database transaction sets `app.institute_id` for that request only. Row-level security uses that value.

## Institute isolation

All institutes share one database and one schema. Every tenant table has an `institute_id` column.

Isolation has two gates:

- The API allows the request only when the signed-in user is a member of that institute.
- PostgreSQL row-level security is the backstop. A query cannot read or write another institute’s rows, even if an API check is missed.

A person may belong to more than one institute. Each request names one institute, and that id must be one of the user’s memberships.

## Roles

Roles live on the membership, not on the user alone. The same person can be an owner in one institute and faculty in another.

| Role | Meaning |
| --- | --- |
| `owner` | Creates and owns the institute |
| `admin` | Manages institute setup and staff |
| `faculty` | Teaches assigned batches |
| `counselor` | Handles enquiries and admissions |
| `front_desk` | Handles day-to-day reception work |

Students and parents are out of the first schema.

## Secrets

The web app may receive only:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_API_BASE_URL`

`GEMINI_API_KEY` and the Supabase service-role key stay on the API. They are never placed in frontend code or in `VITE_` variables. Real values live in an untracked `.env`. `.env.example` lists names and placeholders only.

## What this foundation does not include

Students, batches, fees, attendance, and Gemini features are later slices. The first running skeleton is a health check, JWT verification, an institute check, and a sign-in shell. The first product endpoint after that is `GET /v1/me`, which returns the user’s institute memberships. Tables for `institutes` and `institute_memberships`, plus row-level security, come with that slice and need a real `DATABASE_URL`.
