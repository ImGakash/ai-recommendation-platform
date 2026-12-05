# AI Recommendation & Personalization Platform
## System Documentation, As-Built Specification & Version Development Plan

**Status:** V1 built (backend + SDK). Frontend demo app **removed**.
**Document purpose:** single source of truth for (a) what exists, (b) what is broken, (c) how each future version is implemented.
**Rule:** no version starts until the previous version's exit criteria are met.

---

## 0. How to read this document

| Section | Contains |
|---|---|
| §1–2 | Product definition, core abstractions, repo layout |
| §3 | **V1 as-built** — every file, table, endpoint, algorithm |
| §4 | Known defect register (what is actually broken) |
| §5 | System invariants — rules that must never break in any version |
| §6 | Version development call — sequencing + rationale |
| §7–13 | V1.5 → V7, each fully specified |
| §14–15 | Decision log (locked) and open decisions |
| §16 | Glossary + honest project framing |

Legend: `BUILT` = working in V1 · `DEFECT` = built but wrong · `MISSING` = never built · `PLANNED` = future version.

> As-built details are reconstructed from the build transcript. Items marked **[VERIFY]** must be confirmed against the actual repository before this document is treated as authoritative.

---

## 1. Product definition

### 1.1 One sentence
Reusable infrastructure that lets any application turn raw user interactions into behavioral profiles and personalized recommendations, without building its own recommendation system.

### 1.2 What this is
- A **platform**, consumed by other applications through an SDK.
- **Domain-agnostic**: the platform never learns what a "product", "course", or "movie" is.
- **Behavior-first**: the intelligence asset is the event stream and the derived profile. Recommendations are only the first consumer of that asset.

### 1.3 What this is not
- Not an e-commerce site, LMS, or OTT app.
- Not a chatbot or LLM wrapper.
- Not "the next Amazon recommendation engine".
- Not a no-code product. The consumer is a developer.

### 1.4 Core abstractions (the most important design decision)

The platform understands exactly five concepts:

| Abstraction | Meaning | Supplied by |
|---|---|---|
| **Tenant** | One customer application using the platform | Platform (on signup) |
| **Actor** (`userId`) | Who performed the action | Integrating app |
| **Entity** (`entityId`) | The thing acted upon / recommendable | Integrating app |
| **Category** | A grouping label, meaningful only to the app | Integrating app |
| **Event** (`eventType`) | What happened | Integrating app |
| **Metadata** | Arbitrary app-specific JSON, stored not interpreted | Integrating app |

**Stripe analogy:** Stripe understands `amount`, `currency`, `payment_method` — never `pizza_order`. This platform understands `entity`, `category`, `event` — never `devops` or `sneakers`.

Consequence: adding a new industry requires **zero platform code changes**. Only the tenant's catalog and category labels change.

### 1.5 Two-layer data philosophy

| Layer | Table | Purpose | Property |
|---|---|---|---|
| Historical truth | `Event` | What exactly happened, when | Append-only, never mutated, never deleted |
| Operational intelligence | `Profile` | What the user currently cares about | Derived, incremental, **fully rebuildable from events** |

Rebuildability is a hard invariant (§5). If a scoring bug ships, the fix is: correct the algorithm, replay events, rebuild profiles.

---

## 2. Repository layout

### 2.1 Current (post frontend removal)

```
Ai-platform/
├── backend/
│   ├── prisma/
│   │   └── schema.prisma
│   ├── src/
│   │   ├── app.ts
│   │   ├── lib/prisma.ts
│   │   ├── routes/
│   │   │   ├── event.routes.ts
│   │   │   ├── entity.routes.ts
│   │   │   └── recommendation.routes.ts
│   │   ├── controllers/
│   │   │   ├── event.controllers.ts      [VERIFY singular/plural]
│   │   │   ├── entity.controller.ts
│   │   │   └── recommendation.controller.ts
│   │   ├── services/
│   │   │   ├── event.service.ts
│   │   │   ├── profile.service.ts
│   │   │   ├── entity.service.ts
│   │   │   └── recommendation.service.ts
│   │   └── utils/eventWeights.ts         [VERIFY exists vs local const]
│   ├── .env
│   ├── package.json
│   └── tsconfig.json
├── SDK/
│   └── src/
│       ├── index.ts
│       ├── config.ts
│       ├── user.ts
│       ├── http.ts
│       ├── track.ts
│       ├── recommend.ts
│       └── types.ts
└── shared/
    ├── event.types.ts
    ├── profile.types.ts
    └── recommendation.types.ts
```

`demo-app/` — **DELETED**.

### 2.2 Consequences of removing the frontend

| Consequence | Detail |
|---|---|
| SDK consumer is now **Node.js**, not a browser | Requires Node ≥ 18 (global `fetch`). Must be declared in `engines`. |
| `x-api-key` is now a **server-side secret** | Correct posture. A browser SDK later requires a publishable/secret key split (§12). Do not ship the current key model to a browser. |
| `cors()` in `app.ts` is dead code | Harmless. Keep with a comment, or remove. Minor decision. |
| No visual demo exists | Proof of correctness must come from: seed script + integration tests + `examples/` consumer + README output samples. |
| The "external consumer" test still exists | `examples/node-consumer.ts` must import the SDK **as a package**, never backend internals. This preserves the original architectural validation the demo app provided. |
| No UI surface for profiles/catalog | Debugging happens via Prisma Studio, `GET /entities`, and the (missing) `GET /profiles/:userId`. |

### 2.3 Target layout (from V1.5)

```
Ai-platform/
├── packages/
│   ├── shared/          # real workspace package, consumed by both sides
│   └── sdk/             # buildable, publishable
├── backend/
├── examples/
│   └── node-consumer.ts
├── pnpm-workspace.yaml
└── ARCHITECTURE.md
```

Reason for the move: `shared/` currently exists but is **not imported by either side** — the SDK re-declares its own types. A shared contract that nobody consumes is not a contract. Workspaces make the import real.

---

## 3. V1 — As-Built Specification

### 3.1 Scope

**In scope:** event ingestion, weighted category profile building, entity catalog, rule-based recommendation retrieval, thin TypeScript SDK, layered Express backend, PostgreSQL persistence.

**Explicitly out of scope (never built):** image input, voice input, embeddings, vector search, LLM integration, session intent, recency decay, ranking, dwell time, anonymous users, batching, authentication, tenant isolation enforcement, tests, SDK packaging, deployment, any UI.

**V1 success statement:** two users with different behavior receive different recommendations from the same code path. **Achieved.**

### 3.2 Technology stack

| Component | Choice | Why |
|---|---|---|
| Language | TypeScript (backend + SDK) | SDKs are contracts; types make the contract compiler-enforced |
| Runtime | Node.js ≥ 18 | Global `fetch` in SDK, no HTTP dependency |
| HTTP framework | Express | Minimal, well-understood, no magic |
| Database | PostgreSQL (Supabase) | Structured relational data, constraints, transactions, future `pgvector` |
| ORM | Prisma 7 | Type-safe queries, migrations |
| DB driver | `pg` + `@prisma/adapter-pg` | Prisma 7 driver-adapter architecture |
| Hosting | Supabase = managed Postgres only | Supabase Auth/Storage/Realtime **not used** |
| Client | TypeScript SDK | Hides endpoints, payloads, headers, identity |

**Prisma 7 layering (why the extra hop exists):**
```
Service → PrismaClient → PrismaPg adapter → pg Pool → Supabase Postgres
```
Prisma no longer owns the socket. `pg` owns connections; the adapter bridges Prisma's query engine to that driver. The `Pool` exists so N concurrent requests reuse M connections instead of opening N sockets.

### 3.3 Runtime architecture

```
Node consumer application
        │  sdk.trackEvent() / sdk.getRecommendations()
        ▼
SDK (thin client, zero intelligence)
        │  fetch + x-api-key
        ▼
Express app.ts
        ▼
Routes  →  Controllers  →  Services  →  Prisma  →  pg Pool  →  Postgres
                              │
              ┌───────────────┼────────────────┐
              ▼               ▼                ▼
        event.service   profile.service   recommendation.service
              │               │                │
           Event           Profile           Entity
```

**Layer contract (must hold in every version):**

| Layer | Allowed to do | Forbidden |
|---|---|---|
| Route | Map URL + verb to a controller | Any logic |
| Controller | Parse/validate HTTP, call service, shape response | Business rules, direct Prisma calls |
| Service | Business rules, orchestration, transactions | Knowing about `req`/`res` |
| Lib | Infrastructure (DB client, logger) | Business rules |

### 3.4 Flow A — Event ingestion (as-built)

```
sdk.trackEvent({ eventType:"purchase", entityId:"docker-course", category:"devops" })
  → track.ts: body = { userId: getCurrentUser(), tenantId: config.apiKey, ...event }
  → http.ts: POST {endpoint}/events, headers { Content-Type, x-api-key }
  → event.routes.ts: router.post("/", trackEvent)
  → event.controllers.ts: tenantId = header["x-api-key"] || body.tenantId || "default_tenant"
  → event.service.ts processEvent():
        1. prisma.entity.upsert(...)        ← auto catalog registration (DEFECT D-15)
        2. prisma.event.create(...)         ← historical truth
        3. updateUserProfile(...)           ← derived intelligence
  → profile.service.ts: weight = EVENT_WEIGHTS[eventType] || 0
        findUnique → exists ? update(score + weight) : create(score = weight)
  → 201 { success: true, data: event }
```

### 3.5 Flow B — Recommendation retrieval (as-built)

```
sdk.getRecommendations()
  → recommend.ts: get(`/recommendations/${getCurrentUser()}`)
  → http.ts: GET (NO x-api-key header — DEFECT D-13)
  → recommendation.controller.ts → recommendation.service.ts:
        1. profile.findMany({ where:{ userId }, orderBy:{ score:"desc" } })
        2. if empty → return []
        3. topCategories = first 3 categories
        4. entity.findMany({ where:{ category:{ in: topCategories } } })   ← no tenant filter (D-02)
        5. if empty → return [{ category, score, reason }]                 ← shape change (D-10)
  → 200 { success: true, data: [...] }
```

### 3.6 Data model — field by field

#### `Event` — append-only behavioral log
| Field | Type | Notes |
|---|---|---|
| `id` | String `@id @default(uuid())` | Surrogate key |
| `userId` | String | Actor, opaque to platform |
| `tenantId` | String | Owning application |
| `eventType` | String | `view` / `click` / `save` / `purchase` (not DB-enforced) |
| `entityId` | String | App's item identifier |
| `category` | String | App-defined label |
| `metadata` | Json? | App-specific, uninterpreted |
| `createdAt` | DateTime `@default(now())` | Event time (server-assigned) |

Missing: index on `(tenantId, userId, createdAt)`, index on `(tenantId, entityId)`, FK to Tenant, idempotency key.

#### `Profile` — derived interest scores
| Field | Type | Notes |
|---|---|---|
| `id` | String `@id` | Surrogate |
| `userId` | String | Actor |
| `category` | String | Label |
| `score` | Int `@default(0)` | Monotonically increasing in V1 |
| `updatedAt` | DateTime `@updatedAt` | Last write |
| — | `@@unique([userId, category])` | One row per user+category |

**Critical omission: no `tenantId`.** See D-01.

#### `Entity` — recommendable catalog
| Field | Type | Notes |
|---|---|---|
| `id` | String `@id` | Surrogate |
| `tenantId` | String | Owner |
| `entityId` | String `@unique` | **Globally** unique — should be per-tenant (D-03) |
| `title` | String | Display label |
| `category` | String | Must match profile labels to be recommendable |
| `metadata` | Json? | Price, difficulty, brand, etc. |
| `createdAt` | DateTime | Ingestion time |

Missing: `@@unique([tenantId, entityId])`, index on `(tenantId, category)`, `updatedAt`, popularity counters.

#### Tables planned but never created
`Tenant` (needed for auth), `users` (not needed — userId is opaque), `recommendations` (correctly omitted — computed on read).

### 3.7 Backend modules — complete inventory

| File | Responsibility | Inputs → Outputs | State |
|---|---|---|---|
| `src/app.ts` | Express bootstrap: `cors()`, `express.json()`, route mounting, health `GET /`, `listen(5000)` | — | Process |
| `src/lib/prisma.ts` | Single `pg Pool` + `PrismaPg` adapter + `PrismaClient`; imports `dotenv/config` | `DATABASE_URL` | Singleton pool |
| `routes/event.routes.ts` | `POST /` → `trackEvent` | — | None |
| `routes/entity.routes.ts` | `POST /` → `addEntity`, `GET /` → `fetchEntities` | — | None |
| `routes/recommendation.routes.ts` | `GET /:userId` → `fetchRecommendations` | — | None |
| `controllers/event.controllers.ts` | Tenant extraction, call `processEvent`, 201/500 | `req.body` → JSON | None |
| `controllers/entity.controller.ts` | Call `createEntity` / `getAllEntities` | `req.body` → JSON | None |
| `controllers/recommendation.controller.ts` | Read `req.params.userId`, call service | params → JSON | None |
| `services/event.service.ts` | Orchestrate: entity upsert → event create → profile update | event payload → saved Event | None |
| `services/profile.service.ts` | Weight lookup + score accumulation | `(userId, category, eventType)` → void | None |
| `services/entity.service.ts` | `createEntity`, `getAllEntities` | payload → Entity | None |
| `services/recommendation.service.ts` | Profile read → top-3 categories → catalog query → fallback | `userId` → array | None |
| `utils/eventWeights.ts` | Single source of truth for weights **[VERIFY]** | — | Const |

**Why services exist:** tomorrow a Kafka consumer, cron job, or admin API needs the same profile logic. Services make that reuse possible without duplicating rules. This is the layer that will absorb V2–V5 intelligence.

### 3.8 SDK modules — complete inventory

Public surface (4 methods, intentionally small):
```ts
const sdk = new AIRecommendationSDK();
sdk.init({ apiKey, endpoint });
sdk.identifyUser(userId);
await sdk.trackEvent({ eventType, entityId, category, metadata? });
const recs = await sdk.getRecommendations();
```

| File | Responsibility | As-built detail |
|---|---|---|
| `index.ts` | Public class, hides all internals | Uses `import type` for `SDKConfig`, `EventPayload` (verbatimModuleSyntax) |
| `config.ts` | Hold `{ apiKey, endpoint }` | Module-level `let config`; `getConfig()` throws if uninitialized |
| `user.ts` | Hold current `userId` | Module-level `let currentUserId`; `getCurrentUser()` throws if unset |
| `http.ts` | All network I/O | `post()` sends `Content-Type` + `x-api-key`; `get()` sends **nothing**; both `return response.json()` with no status check |
| `track.ts` | Enrich payload with identity | `{ userId, tenantId: config.apiKey, ...event }` |
| `recommend.ts` | Fetch recommendations for current user | `GET /recommendations/:userId` |
| `types.ts` | SDK-side `EventPayload` | `eventType` union, `entityId`, `category`, `metadata?` — **no** `userId`/`tenantId` |

**Design rule:** SDK contains **zero** intelligence. No scoring, no caching, no ranking, no batching in V1. All intelligence lives server-side so it can evolve without every consumer upgrading.

**Design rule:** the consumer must never import `config.ts`, `user.ts`, `http.ts`, or anything from `backend/`.

### 3.9 API reference (as-built)

| Method | Path | Auth | Request | Success | Failure |
|---|---|---|---|---|---|
| GET | `/` | none | — | `200 { message }` | — |
| POST | `/events` | `x-api-key` (unverified) | `{ userId, tenantId?, eventType, entityId, category, metadata? }` | `201 { success, data: Event }` | `500 { success:false, message }` (leaks raw error) |
| POST | `/entities` | none | `{ tenantId, entityId, title, category, metadata? }` | `201 { success, data: Entity }` | `500` |
| GET | `/entities` | none | — | `200 { success, data: Entity[] }` (**all tenants**) | `500` |
| GET | `/recommendations/:userId` | none | — | `200 { success, data: Entity[] \| {category,score,reason}[] \| [] }` | `500` |
| GET | `/profiles/:userId` | — | — | **MISSING** — planned, never built | — |

### 3.10 Algorithms (as-built)

**Profile scoring**
```
weight(eventType) = { view:1, click:3, save:5, purchase:10 }[eventType] ?? 0
Profile[userId, category].score += weight
```
Worked example: `purchase docker-course (devops)` → devops=10; `click kubernetes-course (devops)` → devops=13; `view node-course (backend)` → backend=1.

Properties: monotonic, unbounded, no decay, no normalization, frequency implicitly counted, dwell time ignored, recency ignored.

**Candidate selection**
```
categories = top 3 Profile rows by score DESC
result     = Entity where category IN categories      // no tenant filter, no limit, no order
if result empty → return top 3 { category, score, reason }
```

This is **filtering, not ranking**. There is no score attached to a returned entity, no ordering guarantee, no exclusion of already-consumed items, and no cap on result size.

### 3.11 The six AI-applied patches — ledger

| # | File | Patch | Verdict | Action |
|---|---|---|---|---|
| 1 | `SDK/track.ts` | Attach `tenantId = config.apiKey` | Works; conflates secret with identity | **Remove in V1.5** — server derives tenant from verified key |
| 2 | `backend/lib/prisma.ts` | `ssl:{rejectUnauthorized:false}` | Connects, but disables cert verification | **Replace** with verified TLS in V1.5 |
| 3 | `event.controllers.ts` | Header/body tenant extraction + `"default_tenant"` fallback + expose `error.message` | Wrong layer; silent wrong-tenant writes; info leak | **Replace** with middleware + error handler |
| 4 | `event.service.ts` | Auto `entity.upsert` inside `processEvent`, silent `catch {}` | Inverts catalog ownership; swallows failures | **Remove** (or gate behind explicit tenant flag) |
| 5 | `recommendation.service.ts` | Fallback returns category scores instead of `[]` | Good UX intent, breaks response contract | **Keep intent, fix shape** — discriminated `source` field |
| 6 | `SDK/index.ts` | `import type` for verbatimModuleSyntax | Correct | **Keep** |

### 3.12 Proving V1 works without a frontend

Required artifacts (all cheap, no UI):

1. `backend/prisma/seed.ts` — creates 2 tenants, ~12 entities across 3 categories, and event histories for `userA` (devops-heavy) and `userB` (frontend-heavy).
2. `examples/node-consumer.ts` — imports the SDK as a package, runs init → identify → track → recommend for both users, prints results side by side.
3. `backend/test/integration/` — asserts: event persisted, score arithmetic correct, userA ≠ userB recommendations, tenant A never sees tenant B entities.
4. `README.md` — quickstart, env vars, curl examples, **pasted sample output** showing the two users diverging.
5. HTTP collection (Bruno or Postman) committed to the repo.

Item 3's cross-tenant assertion will **fail today**. That failure is the point — it documents D-01/D-02 precisely.

---

## 4. Known defect register

Severity: **P0** = correctness/security, blocks any real use · **P1** = quality/contract · **P2** = hygiene.

| ID | Sev | Location | Defect | Impact | Fixed in |
|---|---|---|---|---|---|
| D-01 | P0 | `Profile` schema | No `tenantId`; unique is `[userId, category]` | Same `userId` in two tenants shares one score row — cross-tenant data merge | V1.5 |
| D-02 | P0 | `recommendation.service.ts` | Catalog query has no `tenantId` filter | Tenant A's user is recommended tenant B's items | V1.5 |
| D-03 | P0 | `Entity.entityId @unique` | Global uniqueness | Two tenants cannot both own `prod_1`; upsert overwrites across tenants | V1.5 |
| D-04 | P0 | No `Tenant` model | `x-api-key` read as identity, never verified | Anyone can write into any tenant by setting any header | V1.5 |
| D-05 | P0 | `GET /recommendations/:userId`, `GET /entities` | No auth at all | Read any user's interests; dump entire cross-tenant catalog | V1.5 |
| D-06 | P0 | `profile.service.ts` | `findUnique` → `existing.score + w` → `update` | Concurrent events lose increments (read-modify-write race) | V1.5 |
| D-07 | P1 | `event.service.ts` | `event.create` and profile update not in one transaction | Failure between them drifts history from profile | V1.5 |
| D-08 | P1 | All controllers | No validation; `req.body` → Prisma directly | Malformed rows; unknown `eventType` silently scores 0 but still writes an event | V1.5 |
| D-09 | P1 | `shared/` | Not imported by backend or SDK; SDK re-declares types | The contract-drift problem `shared/` was created to prevent | V1.5 |
| D-10 | P1 | `recommendation.service.ts` | Returns `Entity[]` **or** `{category,score,reason}[]` | Consumer cannot type the response; must guess shape | V1.5 |
| D-11 | P1 | `recommendation.service.ts` | No `take`, no `orderBy`, no seen-exclusion | Unbounded results, arbitrary order, recommends what the user just bought | V1.5 |
| D-12 | P1 | `SDK/config.ts`, `user.ts` | Module-level state | Two SDK instances share config and user — the class API is misleading | V1.5 |
| D-13 | P1 | `SDK/http.ts` | `get()` omits `x-api-key` | Inconsistent auth; breaks the moment GETs are protected | V1.5 |
| D-14 | P1 | `SDK/http.ts` | No `response.ok`, timeout, retry, typed errors | A 500 body is returned as if it were data | V1.5 |
| D-15 | P1 | `event.service.ts` | Auto entity upsert + empty `catch {}` | Platform invents the customer's catalog; failures invisible | V1.5 |
| D-16 | P1 | `lib/prisma.ts` | `rejectUnauthorized:false` | TLS MITM exposure | V1.5 |
| D-17 | P2 | `event.controllers.ts` | `error.message` returned to client | Internal detail disclosure | V1.5 |
| D-18 | P1 | Schema | No indexes on hot paths | Full scans as event volume grows | V1.5 |
| D-19 | P2 | Repo | No tests, seed, `.env.example`, README | Unverifiable, unonboardable | V1.5 |
| D-20 | P2 | `SDK/` | No build, `exports`, `.d.ts`, publish path | It is a folder, not an installable SDK | V6 |
| D-21 | P1 | `event.controllers.ts` | `"default_tenant"` fallback | Misattributed data instead of a loud 401 | V1.5 |
| D-22 | — | Design | No recency decay; scores only grow | Stale interests never fade; view-spam inflates | V2 |
| D-23 | P2 | `SDK/track.ts` | `...event` spread **after** server fields | A caller can override `userId`/`tenantId` | V1.5 |
| D-24 | P2 | `GET /entities` | No pagination | Unbounded response | V1.5 |
| D-25 | P2 | `app.ts` | No error middleware, request IDs, rate limit, structured logs | Poor operability | V1.5 |

**Honest summary:** V1's architecture thinking is strong; its implementation is ~300 lines of CRUD plus a counter, and the multi-tenancy claim in the old description is **not supported by the code**. V1.5 exists to make the claims true.

---

## 5. System invariants (never break these, in any version)

1. **Tenant scoping is total.** Every read and write of every tenant-owned row is filtered by `tenantId`. No exceptions, no "admin" backdoors without explicit audit.
2. **Events are append-only.** Never update or delete an event (except a compliance erasure path, V6).
3. **Profiles are rebuildable.** Any derived value must be recomputable from events + catalog by a replay job.
4. **The SDK stays thin.** Intelligence changes ship server-side. Consumers must not need an upgrade to get better recommendations.
5. **The platform never learns domain semantics.** `category` and `eventType` are opaque labels; weights are tenant configuration, not platform knowledge.
6. **The catalog belongs to the tenant.** Events reference entities; they do not define them.
7. **Layer boundaries hold.** Controllers never touch Prisma; services never touch `req`/`res`.
8. **One response envelope.** Success and error shapes are stable and discriminated; no silent union types.
9. **Server-controlled fields win.** `tenantId` and identity are derived server-side, never trusted from the body.
10. **Every version ships with a measurement.** If you cannot show it improved something, it does not ship.

---

## 6. Version development call (recommended sequencing)

### 6.1 The call

| Version | Theme | One-line goal | Unlocks |
|---|---|---|---|
| **V1** ✅ | Vertical slice | Behavior in → different recommendations out | Everything |
| **V1.5** | Hardening | Make the existing claims actually true | Trust, real multi-tenancy |
| **V2** | Ranking & behavioral intelligence | From filtering to scored, decayed, ranked results | Measurable quality, evaluation harness |
| **V3** | Session intent & need prediction | Recommend what the user needs *next*, not more of the same | The original differentiator |
| **V4** | Semantic layer (text + pgvector) | Meaning-based retrieval and semantic profiles | Hybrid retrieval |
| **V5** | Multimodal (image + voice) | Images and speech collapse into the same vector space | The "multimodal" claim |
| **V6** | Developer platform maturity | Publishable SDK, keys, batching, analytics, dashboard | Real external users |
| **V7** | Scale & production | Event pipeline, caching, partitioning, observability | Only if load demands it |

### 6.2 Why this order (the reasoning, not the list)

- **Harden before features.** Adding ranking on top of a leaking, unauthenticated, race-prone data layer multiplies the bug surface. V1.5 is not optional.
- **Ranking before AI.** V2 introduces the *scoring function* and the *evaluation harness*. Every later version is just a new signal feeding that function. Without V2, V4/V5 produce embeddings nobody can prove are useful.
- **Intent before semantics.** V3 delivers the actual product thesis ("recommend what the user needs") using cheap co-occurrence statistics. Embeddings are an improvement to retrieval, not the thesis itself.
- **Text before image/voice.** Voice is STT → the V4 text path. Image needs a shared embedding space, which V4 establishes. Doing V5 first means building the representation layer twice.
- **Packaging last, deliberately.** Publishing an SDK freezes its public API. Do it after the contract stabilizes in V1.5–V3, not before.
- **Scale only on evidence.** Kafka/Redis/partitioning are V7 because there is no load. Adopting them earlier is complexity without a problem.

### 6.3 Gate rule
A version begins only when the previous version's **exit criteria** are demonstrably met (tests green, metric recorded, docs updated). No parallel versions.

---

## 7. V1.5 — Hardening (no new features)

**Goal:** every claim in §1 and §3 becomes true. Zero new capability. This is the highest-value work in the entire roadmap.

### 7.1 Schema changes

```prisma
model Tenant {
  id         String   @id @default(uuid())
  name       String
  apiKeyHash String   @unique
  settings   Json     @default("{}")
  createdAt  DateTime @default(now())
  events     Event[]
  entities   Entity[]
  profiles   Profile[]
}

model Event {
  id        String   @id @default(uuid())
  tenantId  String
  tenant    Tenant   @relation(fields: [tenantId], references: [id])
  userId    String
  eventType String
  entityId  String
  category  String
  metadata  Json?
  createdAt DateTime @default(now())
  @@index([tenantId, userId, createdAt])
  @@index([tenantId, entityId])
}

model Profile {
  id        String   @id @default(uuid())
  tenantId  String
  tenant    Tenant   @relation(fields: [tenantId], references: [id])
  userId    String
  category  String
  score     Int      @default(0)
  updatedAt DateTime @updatedAt
  @@unique([tenantId, userId, category])
  @@index([tenantId, userId, score])
}

model Entity {
  id        String   @id @default(uuid())
  tenantId  String
  tenant    Tenant   @relation(fields: [tenantId], references: [id])
  entityId  String
  title     String
  category  String
  metadata  Json?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([tenantId, entityId])
  @@index([tenantId, category])
}
```

**Migration plan (existing data):** add `tenantId` nullable → create a Tenant per distinct existing `Event.tenantId` → backfill `Profile.tenantId` by joining events on `userId` → set NOT NULL → drop old unique, add new composite uniques. Write this as an explicit SQL migration, not `migrate dev` auto-magic, and test on a copy first.

### 7.2 Authentication & tenant resolution

- Key format: `ak_live_<32 random bytes hex>`. Store **SHA-256 hash** only; show the plaintext once at creation.
- Middleware runs before every route except `GET /health`.

```ts
// middleware/tenant.ts
export async function resolveTenant(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-api-key");
  if (!key) return res.status(401).json({ success: false, error: { code: "MISSING_API_KEY" } });

  const apiKeyHash = createHash("sha256").update(key).digest("hex");
  const tenant = await prisma.tenant.findUnique({ where: { apiKeyHash } });
  if (!tenant) return res.status(401).json({ success: false, error: { code: "INVALID_API_KEY" } });

  req.tenantId = tenant.id;   // typed via Express Request augmentation
  next();
}
```

Consequences: `"default_tenant"` fallback deleted (D-21); SDK stops sending `tenantId` (D-01 patch #1 reversed); `GET` routes now authenticated (D-05); `x-api-key` required on SDK `get()` (D-13).

### 7.3 Atomic, race-free profile updates

```ts
await tx.profile.upsert({
  where: { tenantId_userId_category: { tenantId, userId, category } },
  update: { score: { increment: weight } },
  create: { tenantId, userId, category, score: weight },
});
```
`increment` compiles to `SET score = score + $1` inside Postgres — atomic, no lost updates (D-06).

### 7.4 Transactional ingestion

```ts
export async function processEvent(tenantId: string, input: EventInput) {
  const weight = weightFor(tenantId, input.eventType);
  return prisma.$transaction(async (tx) => {
    const event = await tx.event.create({ data: { ...input, tenantId } });
    await applyProfileDelta(tx, tenantId, input.userId, input.category, weight);
    return event;
  });
}
```
Fixes D-07. Remove the entity auto-upsert entirely (D-15). Keep transactions short — relevant if using Supabase's transaction pooler on port 6543.

### 7.5 Validation at the boundary

Zod schemas in `packages/shared`, imported by backend **and** SDK (fixes D-09):
- `eventType`: enum, reject unknown with `422` (not silent 0).
- `userId`, `entityId`, `category`: non-empty, length-capped, trimmed.
- `metadata`: JSON object, max serialized size (e.g. 8 KB).
- Reject unknown top-level keys (`.strict()`), so typos fail loudly.

### 7.6 One response envelope

```ts
type ApiResponse<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string; requestId: string } };

type RecommendationResult = {
  source: "catalog" | "affinity_fallback" | "cold_start";
  items: RecommendedItem[];
};
```
`source` replaces the silent shape swap (D-10). The consumer branches on a discriminator, not on guesswork. Raw error text never leaves the server (D-17); a central error middleware maps known errors to codes and everything else to `INTERNAL_ERROR` + logged `requestId`.

### 7.7 Bounded, ordered, tenant-scoped recommendations

```ts
const profiles = await prisma.profile.findMany({
  where: { tenantId, userId }, orderBy: { score: "desc" }, take: 3,
});
if (!profiles.length) return { source: "cold_start", items: [] };

const consumed = await prisma.event.findMany({
  where: { tenantId, userId, eventType: { in: ["purchase"] } },
  select: { entityId: true }, distinct: ["entityId"],
});

const scoreByCategory = new Map(profiles.map(p => [p.category, p.score]));
const candidates = await prisma.entity.findMany({
  where: {
    tenantId,
    category: { in: [...scoreByCategory.keys()] },
    entityId: { notIn: consumed.map(c => c.entityId) },
  },
  take: 200,
});

const items = candidates
  .map(e => ({ ...e, score: scoreByCategory.get(e.category) ?? 0 }))
  .sort((a, b) => b.score - a.score)
  .slice(0, limit);
```
Fixes D-02, D-11. In-memory sorting of ≤200 rows is acceptable here; V2 replaces this with a proper scorer.

### 7.8 SDK refactor

- **Instance state** (fixes D-12): `private config`, `private userId` on the class; `createHttpClient(config)` factory replaces module-level `getConfig()`.
- **`get()` sends `x-api-key`** (D-13).
- **Status handling** (D-14): check `response.ok`; throw typed `SDKError { code, status, requestId }`; `AbortController` timeout (default 10 s); no retry on 4xx, bounded retry with jitter on 5xx/network.
- **Server fields win** (D-23): `{ ...event, userId: this.userId }` — identity spread last.
- **Stop sending `tenantId`** — server derives it.
- Remove the no-op `Omit<EventPayload, "userId">`; import the shared type.
- Declare `engines: { node: ">=18" }`.

### 7.9 Infrastructure & hygiene
- TLS: `ssl: { rejectUnauthorized: true }` with the Supabase CA (or `sslmode=verify-full` in the URL). Fixes D-16.
- Connection mode decision: session `5432` vs transaction `6543` — interactive `$transaction` prefers session mode.
- `GET /profiles/:userId` — finally build it (tenant-scoped).
- `POST /entities/bulk` — explicit catalog sync, upsert on `[tenantId, entityId]`. Replaces auto-registration.
- Pagination on `GET /entities` (`?limit=&cursor=`).
- Request ID middleware + structured logs + central error handler + basic rate limit per tenant.
- `.env.example`, `README.md`, seed script, Bruno/Postman collection, `examples/node-consumer.ts`.
- Integration test suite (Vitest + supertest) against a test database.

### 7.10 Implementation order
1. Workspaces + `packages/shared` with Zod schemas and types (both sides import it).
2. `Tenant` model + key hashing + middleware + error envelope.
3. Schema `tenantId` migration + backfill + indexes.
4. Thread `tenantId` through **every** service signature and query.
5. Atomic upsert + transaction; delete auto-entity-upsert.
6. Validation on all endpoints.
7. Recommendation rewrite (scoped, bounded, ordered, exclusion, `source`).
8. SDK refactor (instance state, headers, errors, timeout).
9. `GET /profiles/:userId`, `POST /entities/bulk`, pagination.
10. TLS, logs, error middleware, rate limit.
11. Seed + tests + examples + README.

### 7.11 Exit criteria
- Cross-tenant test proves isolation for events, profiles, entities, recommendations.
- Missing/invalid key → `401` on every protected route.
- 50 parallel events on one category → score exactly `Σ weights` (no lost updates).
- Unknown `eventType` → `422`, no row written.
- SDK returns typed errors on 4xx/5xx; two instances are independent.
- `examples/node-consumer.ts` runs using only the SDK's public API.
- `shared/` imported by both sides; zero duplicated type definitions.
- Defects D-01…D-21, D-23…D-25 closed.

**Do not add a single feature in this version.**

---

## 8. V2 — Ranking & behavioral intelligence

**Goal:** replace "filter by top categories" with a real scoring function over decayed behavior, and build the harness that proves quality.

### 8.1 New concepts
- **Recency decay** — an interest half-life; old signals fade.
- **Dwell time** — engagement depth, not just clicks.
- **Tenant-configurable weights** — the platform stops hardcoding `purchase=10`.
- **Popularity & freshness** — entity-side signals.
- **Diversity** — don't return 10 items from one category.
- **Explanation** — every recommendation states why.
- **Offline evaluation** — Recall@K, MRR, coverage vs the V1 baseline.

### 8.2 Schema changes
- `Profile`: `score Float`, `eventCount Int`, `lastEventAt DateTime`, `decayedAt DateTime`.
- `Entity`: `viewCount`, `conversionCount`, `popularityScore Float`, `publishedAt`.
- `Tenant.settings`: `{ eventWeights: {...}, halfLifeDays: 14, rankingWeights: {...} }`.
- New `RecommendationLog(id, tenantId, userId, entityId, score, rank, signals Json, servedAt)` — required for measurement and later CTR attribution.

### 8.3 Decay: lazy, on write (recommended)
```
Δt   = now - profile.decayedAt          (in days)
base = profile.score * 2^(-Δt / H)      // H = half-life
new  = base + weight(eventType, dwell)
```
Store `decayedAt = now`. No cron, no full-table rewrite; each row decays only when touched. A nightly **replay job** recomputes from events to correct drift and validate rebuildability (invariant #3).

Alternative for exactness: SQL aggregation with `EXP(-LN(2) * age_days / H)` over events. Use it in the replay job, not the hot path.

Dwell weight: `weight * clamp(log(1 + dwellSeconds / 10), 0.5, 3)` — bounded so a forgotten open tab cannot dominate.

### 8.4 Ranking function
```
final(e, u) = w_a * affinity(u, e.category)
            + w_p * popularity(e)
            + w_f * freshness(e)
            + w_m * metadataMatch(u, e)
            - penalty_seen(u, e)
```
Each signal min-max normalized to `[0,1]` across the candidate set; weights from `Tenant.settings`, summing to 1. Diversity pass: greedy re-selection capping any single category at ⌈limit/3⌉.

Every item returns `reasons: [{ signal: "affinity", contribution: 0.62 }, ...]`.

### 8.5 Retrieval strategy
Candidate generation (cheap, SQL, tenant-scoped, ~200–500 rows) → scoring (in-process) → diversity → truncate to `limit`. Keep generation and scoring **separate functions** — V3/V4 add generators, V2's scorer stays untouched. This separation is the architectural payoff of doing V2 before V4.

### 8.6 Cold start
No profile → tenant-level popular entities, `source: "cold_start"`. Never return a bare `[]` without a discriminator.

### 8.7 Evaluation harness (the most important deliverable)
- Split each user's event timeline: train = first 80%, holdout = last 20%.
- Build profiles from train only; predict top-10; compare against holdout conversions.
- Metrics: **Recall@10, MRR, catalog coverage, intra-list diversity**.
- Baseline = V1.5 logic. Record both in `docs/evaluation.md`.

### 8.8 API changes
- `GET /recommendations/:userId?limit=10&surface=home`
- `PUT /tenant/settings` (weights, half-life)
- Response items gain `score`, `reasons`.

### 8.9 Implementation order
1. `RecommendationLog` + evaluation harness **first** (measure the baseline before changing anything).
2. Schema: float scores, decay timestamps, entity counters.
3. Lazy decay + replay job + rebuild test.
4. Tenant-configurable weights + dwell handling.
5. Signal normalizers + scorer + diversity.
6. Cold-start path.
7. Re-run harness, record lift.

### 8.10 Exit criteria
- Replay job reproduces profiles from events within tolerance.
- Measured Recall@10 improvement over V1.5 baseline, recorded.
- Every returned item carries a score and human-readable reasons.
- Half-life and weights changeable per tenant without code deploy.
- p95 recommendation latency recorded and within an agreed budget.

**Not in V2:** embeddings, sessions, LLMs, image, voice.

---

## 9. V3 — Session intent & need prediction

**Goal:** deliver the original thesis — infer what the user is trying to accomplish *right now* and recommend the complement, not more of the same.

### 9.1 Two profiles, two timescales

| | Long-term profile | Session profile |
|---|---|---|
| Half-life | ~14 days | ~30 minutes |
| Answers | "What does this user like?" | "What are they doing right now?" |
| Storage | `Profile` | `SessionProfile` |

### 9.2 Schema additions
- `Session(id, tenantId, userId, startedAt, lastSeenAt, closedAt)` — SDK generates `sessionId`, rotates after 30 min idle.
- `SessionProfile(tenantId, sessionId, category, score, updatedAt)`.
- `Event.sessionId` (nullable).
- `EntityCooccurrence(tenantId, entityIdA, entityIdB, count, lift)` — mined offline.
- `CategoryTransition(tenantId, fromCategory, toCategory, count, prob)` — mined offline.

### 9.3 Need prediction, v1 = statistics, not ML
Mine per-tenant session sequences in a batch job:
- **Co-occurrence with lift:** `lift(A,B) = P(B|A) / P(B)` — surfaces genuine complements, suppresses merely-popular items.
- **Category transitions:** "users who consumed `laptop` then `keyboard` next bought `monitor`".

This is exactly the "gaming setup" / "preparing for interviews" inference from the vision — achieved with counts and conditional probabilities. No model training required, and every prediction is explainable.

### 9.4 Blending
```
final = α * longTermAffinity + β * sessionIntent + γ * cooccurrenceLift + (V2 signals)
```
`α, β, γ` per tenant/surface. Session intent must be able to **override** long-term affinity — that is the whole point (photography lover currently buying a desk setup gets a monitor arm, not a lens).

### 9.5 API changes
- `POST /recommendations` with `{ userId, sessionId, surface, currentEntityId?, limit }` (GET retained for compatibility).
- SDK: auto `sessionId`, `trackEvent` includes it, `getRecommendations({ context })`.

### 9.6 Implementation order
1. Sessions + `sessionId` propagation through SDK and events.
2. `SessionProfile` with short half-life, updated in the ingestion transaction.
3. Batch mining job → co-occurrence + transitions (per tenant, never cross-tenant).
4. Intent generator producing candidates from the current session's last N entities.
5. Blend into V2 scorer; add `session_intent` to `reasons`.
6. Extend harness: **next-event prediction** within held-out sessions.

### 9.7 Exit criteria
- Same user, same long-term profile, different sessions → visibly different recommendations.
- Session intent overrides long-term affinity in a documented test case.
- Next-event prediction beats the V2 baseline.
- Co-occurrence mining is tenant-isolated and rebuildable.

---

## 10. V4 — Semantic layer (text embeddings + pgvector)

**Goal:** retrieval by meaning, not by label equality. Fixes the case where the right item sits in a category the user never touched.

### 10.1 Infrastructure
- `CREATE EXTENSION vector;` on Supabase.
- `EntityEmbedding(tenantId, entityId, model, dim, embedding vector(d), embeddedAt)` with an HNSW (or IVFFlat) cosine index, **filtered by tenant**.
- Embedding worker: start with a Postgres `Job` table + polling worker; upgrade to a queue only when throughput demands it.
- Model versioning: `model` column; on model change, dual-write and backfill before switching reads. Never mix dimensions in one index.

### 10.2 What gets embedded
`title + description + selected metadata text`, per entity. Chunk only if descriptions are long. Store the source text hash to skip unchanged re-embeds (cost control).

### 10.3 New capabilities
1. **Semantic search** — `POST /search { query, limit }` → embed query → cosine top-k, tenant-scoped.
2. **Semantic user profile** — decayed weighted centroid of interacted entity embeddings. Recommends across category boundaries; solves label-mismatch and cold-category problems.
3. **Similar entities** — `GET /entities/:entityId/similar`.
4. **Hybrid retrieval** — union of {category candidates (V1.5), co-occurrence candidates (V3), vector candidates (V4)} → **the unchanged V2/V3 scorer**.

That last point is why V2 came first: retrieval grows, ranking stays stable.

### 10.4 Implementation order
1. Extension + table + index; verify tenant-filtered ANN query plans.
2. Job table + worker + backfill CLI with rate/cost limits.
3. Embed on catalog write (`POST /entities`, `/entities/bulk`).
4. `/search` endpoint.
5. User centroid computation in the replay/nightly job.
6. Vector candidate generator plugged into existing retrieval union.
7. Harness: compare category-only vs vector-only vs hybrid.

### 10.5 Exit criteria
- Semantic search returns correct results for queries with **zero keyword overlap** with titles.
- Hybrid beats category-only Recall@10 on the harness.
- Reindex/model-swap procedure documented and executed once without downtime.
- Embedding cost per 1k entities measured and capped.

**Not in V4:** image, voice, LLM generation.

---

## 11. V5 — Multimodal (image + voice)

**Goal:** the "multimodal" claim becomes real — with **no change to the ranking layer**.

### 11.1 The key architectural decision
All modalities collapse into **one shared representation space**:

```
text  ──► text encoder  ──┐
image ──► image encoder ──┼──► same vector space ──► retrieval ──► V2/V3 scorer
voice ──► STT ──► text  ──┘
```

Voice is an **input adapter**, not a new intelligence path. Image requires a CLIP-style joint text/image encoder so a text query can retrieve an image-embedded entity and vice versa. If the spaces are not aligned, V5 degenerates into two disconnected search systems — that is the failure mode to avoid.

### 11.2 Components
- **Storage:** Supabase Storage (or S3-compatible), signed URLs, per-tenant prefix, size/MIME allowlist.
- **Image path:** upload → validate → store → job → image encoder → `EntityEmbedding` / query vector → cosine retrieval.
- **Voice path:** upload → STT → normalized text → V4 text path; emit a `search` event with `metadata.modality="voice"`.
- **Async contract:** `POST /inputs/image` and `/inputs/voice` return `202 { jobId }`; `GET /jobs/:id` polls. Never block an HTTP request on model inference.
- **SDK:** `trackImage()`, `trackVoice()`, `searchByImage()`, `searchByVoice()` — thin wrappers, no client-side inference.
- **Behavior fusion:** image/voice interactions emit normal events, so profiles and session intent (V3) learn from them automatically. This is the payoff of the event abstraction.

### 11.3 Guardrails
Per-tenant upload quotas, max duration/size, MIME sniffing (not extension trust), PII/consent notice, deletion path, inference cost ceiling, timeout + DLQ for failed jobs.

### 11.4 Exit criteria
- Image query retrieves semantically matching catalog items with no text input.
- Voice query returns results equivalent to the same query typed as text.
- Ranking layer unchanged between V4 and V5 (diff proves it).
- Failed inference jobs land in a DLQ and are replayable.

---

## 12. V6 — Developer platform maturity

**Goal:** a stranger can install, authenticate, integrate, and measure — without talking to you.

### 12.1 SDK packaging (closes D-20)
- Build with `tsup`: ESM + CJS + `.d.ts`, proper `exports` map, `files`, `sideEffects:false`.
- Packages: `@scope/sdk-core`, `@scope/sdk-node`, later `@scope/sdk-react`.
- Semver + changelog + deprecation policy; public API surface frozen and documented.
- `examples/` consumes the **published tarball**, proving installability.

### 12.2 Key model split (mandatory before any browser SDK)
| Key | Where | Grants |
|---|---|---|
| **Secret** `ak_live_*` | Server only | Full tenant API: catalog, profiles, admin |
| **Publishable** `pk_live_*` | Browser/mobile | Event ingestion + user-scoped recommendations only |

Browser additionally requires a short-lived **user token** so a client cannot request another user's recommendations. Getting this wrong is the single most likely security failure in this project's future.

### 12.3 Browser SDK features
Batching (size + time flush), `sendBeacon` on unload, retry with backoff, offline queue in `IndexedDB`, consent gating, `anonymousId` + `alias()` identity resolution (the deferred V1 problem, now solved deliberately), auto page-view tracking.

### 12.4 Analytics & experimentation
- `RecommendationImpression` log → join to click/purchase events → **CTR and conversion attribution** per algorithm version.
- Deterministic bucketing (`hash(userId + experimentId) % 100`) for A/B tests.
- Tenant metrics: active users, event volume, top categories, catalog coverage, recommendation CTR, latency percentiles.

### 12.5 Dashboard (a frontend returns — optional, tenant-facing)
Event stream explorer · profile inspector · catalog manager · recommendation preview with `reasons` · experiment results · API key management. This is an **admin console**, not the deleted demo app.

### 12.6 Compliance & operability
Data export + erasure endpoints (per user, per tenant), retention policy, key rotation, quotas, audit log, docs site + quickstart, status/health endpoints, OpenTelemetry traces.

### 12.7 Exit criteria
- `npm install` → working integration in under 10 minutes, measured on a clean machine.
- Publishable key cannot read another user's data (test proves it).
- CTR attributable to a specific algorithm version.
- One A/B test run end to end with a recorded result.
- Erasure removes a user's events and profiles and is verified.

---

## 13. V7 — Scale & production (only on evidence)

**Trigger:** measured load, not ambition. Do not start this because it looks good on a resume.

| Concern | Solution | Trigger |
|---|---|---|
| Ingestion latency/coupling | API → Kafka/Redpanda → consumers (profile builder, mining, embeddings, analytics) | Sustained write throughput where synchronous profile updates hurt p95 |
| Read hot path | Redis cache of recommendations, invalidated on profile change | Repeated identical reads dominate |
| Event table growth | Monthly partitions, BRIN on `createdAt`, archive to object storage | Table size degrades queries |
| Heavy users | Nightly precomputed recommendations | Recompute cost exceeds freshness need |
| Abuse/quotas | Rate limits, per-tenant quotas, idempotency keys, DLQ, backpressure | Real external traffic |
| Delivery | Docker, CI running migrations + tests, staging/prod split, managed secrets | First external tenant |

**Kafka note:** the event-driven design already fits — `processEvent` becomes a producer, `profile.service` a consumer. Because profiles are rebuildable (invariant #3), the migration is safe: replay events into the new consumer and diff against the old profiles. That property is what makes this version tractable, and it is why it was protected from day one.

---

## 14. Decision log

### 14.1 Locked (do not relitigate)
| Decision | Choice |
|---|---|
| Platform identity | Option C — AI capabilities as reusable infrastructure |
| Domain knowledge | App defines categories/entities; platform stays generic |
| Recommendation input | Derived profiles, not raw-event scans |
| History retention | Keep both events and profiles |
| Anonymous users (V1) | Not supported — authenticated only |
| Event delivery (V1) | One POST per event, no batching |
| SDK intelligence | None — thin client |
| Database | Supabase Postgres (no switch without a real problem) |
| ORM | Prisma 7 + `pg` driver adapter |
| Language | TypeScript everywhere |
| Frontend demo app | **Removed** — V1 is backend + SDK only |
| Recommendation philosophy | Hybrid: affinity + intent (intent lands in V3) |
| Feature scope per version | Frozen; no scope creep across versions |

### 14.2 Open — needs your call
| # | Decision | Options | Recommended default |
|---|---|---|---|
| OD-1 | Primary V1 proof artifact (no frontend) | (a) HTTP collection, (b) `examples/node-consumer.ts`, (c) integration test suite | **All three, with (c) as the authority** |
| OD-2 | SDK consumer target | Node-only now, browser in V6 · or browser immediately | **Node-only now** — keeps `x-api-key` a server secret and defers the key split |
| OD-3 | Version numbering | Keep old "V2 = everything" · or the staged V1.5→V7 split here | **Staged split** |
| OD-4 | Auto entity registration | Delete · or keep behind `Tenant.settings.autoRegisterEntities` | **Delete**; add `POST /entities/bulk` |
| OD-5 | Multi-tenancy | Implement isolation in V1.5 · or drop the claim from all docs | **Implement** — it is the platform's core claim |
| OD-6 | Repo structure | Stay flat · or pnpm workspaces at V1.5 | **Workspaces** — `shared/` must become a real import |
| OD-7 | Timeline | Date-driven · or exit-criteria-driven, parked until the GSoC plan unlocks | **Exit-criteria-driven, no dates** |
| OD-8 | Postgres connection mode | Session `5432` · transaction `6543` | **Session** for interactive transactions |
| OD-9 | Package scope + platform name | needed before V6 | decide early, cheap to change now |
| OD-10 | `cors()` with no browser consumer | keep · remove | **Keep**, commented — browser returns in V6 |

---

## 15. Glossary

| Term | Meaning |
|---|---|
| **Tenant** | One customer application; the isolation boundary |
| **Entity** | Anything recommendable; opaque to the platform |
| **Category** | Tenant-defined grouping label |
| **Event** | Immutable record of one interaction |
| **Profile** | Derived, decayed interest scores per (tenant, user, category) |
| **Affinity** | Long-term "what this user likes" |
| **Intent** | Short-term "what this user is doing now" |
| **Candidate generation** | Cheap retrieval of a few hundred possible items |
| **Ranking** | Scoring and ordering candidates |
| **Half-life** | Time for an interest score to decay to half |
| **Lift** | `P(B\|A)/P(B)` — genuine complementarity, not popularity |
| **Embedding** | Vector representation enabling meaning-based similarity |
| **Recall@K** | Fraction of held-out relevant items appearing in top K |
| **MRR** | Mean reciprocal rank of the first relevant item |
| **Cold start** | No profile yet; fall back to tenant popularity |

---

## 16. Honest framing (for README, resume, interviews)

**Accurate V1 description:**
> A domain-agnostic personalization backend and TypeScript SDK. Applications track user interactions through a four-method SDK; the backend persists an append-only event log, maintains incrementally updated per-category interest profiles in PostgreSQL, and serves catalog-based recommendations. Layered Express/Prisma architecture with a shared type contract.

**Do not claim in V1:** AI/ML, multimodal, embeddings, ranking, production multi-tenancy, real authentication. None exist yet.

**What is genuinely strong today:** the entity/category/event abstraction, the events-versus-derived-profiles split, the thin-SDK boundary, and the catalog-ownership question. Those are real platform-engineering instincts and they survive interview scrutiny.

**What collapses under scrutiny today:** "multi-tenant" (D-01/02/03), "AI" (it is a weighted counter), "SDK" (it is a local folder), and any claim about ranking (there is none).

**Rule for every line of code in this repo:** you must be able to explain why it exists, what breaks without it, and how it evolves — without assistance. The six AI-applied patches (§3.11) are the highest-risk zone; V1.5 rewrites most of them by hand, which is exactly how that risk gets retired.