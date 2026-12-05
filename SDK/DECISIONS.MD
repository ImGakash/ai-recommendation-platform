# ARCHITECTURE.md — Update 1

## A. Decisions resolved (replaces §14.2)

| # | Decision | Resolution |
|---|---|---|
| OD-1 | Proof artifact without a UI | **Deferred.** Keep a committed HTTP collection only. No test suite / examples work now. |
| OD-2 | SDK consumer target | **Server-to-server (Node).** No demo frontend, ever. Real consumer will be an external project's backend. No browser SDK until the key model is split. |
| OD-3 | Version numbering | **Staged V1.5 → V7 accepted.** |
| OD-4 | Auto entity registration | **Remove in V1.5.** Catalog written explicitly via `POST /entities`. Optional per-tenant opt-in flag may return later, after the unique key is fixed. |
| OD-5 | Multi-tenancy | **Implement in V1.5.** The claim stays; the code must earn it. |
| OD-6 | Repo structure | pnpm workspaces at V1.5 (unchanged recommendation). |
| OD-7 | Timeline | Exit-criteria driven, no dates. Project parked. |

### A.1 Consequence of OD-2 (no frontend, server-side consumer)

- `x-api-key` is a **server-side secret**. This is the correct posture and must be preserved.
- A browser SDK would expose the key in the bundle and DevTools. Before any browser client exists, the platform needs a **publishable key + short-lived user token** split. That is V6 work, not now.
- `cors()` is dead code. Keep it commented; the browser path returns in V6.
- There is no visual demo and no plan for one. Correctness is demonstrated by an HTTP collection now, and by a real external backend integration later.

---

## B. Tenant isolation — confirmed failure analysis (expands §3.6, §4)

**Confirmed schema state:** `Event.tenantId` ✅ present · `Entity.tenantId` ✅ present · `Profile.tenantId` ❌ **absent**.

### B.1 Failure 1 — cross-tenant score merging (D-01)

`@@unique([userId, category])` permits exactly one row per user+category, globally.

```
tenant smartmart : u1 purchase prod_1 (audio)  → +10
tenant music-app : u1 view     song_1 (audio)  → +1
Profile row      : (u1, audio) = 11            ← owned by neither tenant
```

The platform does not control `userId` format — tenants supply opaque strings, and `u1` / `1` are common. Collision is a design certainty, not an edge case.

### B.2 Failure 2 — cross-tenant recommendation leakage (D-02)

```ts
profile.findMany({ where: { userId } })                    // no tenantId
entity.findMany({ where: { category: { in: topCats } } })   // no tenantId
```

Reads profile rows from every tenant for that `userId`, then returns entities from every tenant. Occurs **even when category labels differ**. Additionally `GET /recommendations/:userId` has no auth, so any caller can enumerate any user.

### B.3 Failure 3 — silent cross-tenant catalog overwrite (D-15 → **upgraded to P0**)

`Entity.entityId String @unique` is global. The auto-upsert added by AI patch #4 keys on it alone:

```ts
prisma.entity.upsert({
  where: { entityId: event.entityId },   // matches ANY tenant's row
  update: { category, title, metadata }, // tenantId not set → ownership unchanged
  create: { tenantId, ... },
});
```

Sequence:
1. SmartMart owns `Entity(prod_1, tenant=smartmart, "Boat Headphones", audio)`.
2. Another tenant tracks an event on their own `prod_1`.
3. Upsert **matches SmartMart's row** and rewrites its title/category.
4. `tenantId` still reads `smartmart`. SmartMart's catalog now contains another tenant's data.
5. `catch {}` discards all evidence.

This is silent data corruption across a tenant boundary, caused by an event write. It is the strongest argument for both OD-4 (remove auto-upsert) and invariant #6 (*events reference entities; they do not define them*).

**Register update:** D-15 severity P1 → **P0**.

---

## C. V1.5 tenant fix — exact recipe (replaces §7.1–7.2 detail)

### C.1 Schema

```prisma
model Profile {
  id        String   @id @default(uuid())
  tenantId  String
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
  entityId  String              // @unique REMOVED
  title     String
  category  String
  metadata  Json?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([tenantId, entityId])
  @@index([tenantId, category])
}
```

### C.2 Backfill by rebuild, not by guess

Existing `Profile` rows may already be merged across tenants. A merged score **cannot be un-merged** by adding a column. The correct migration is to discard profiles and recompute them from `Event`, grouped by tenant. This is invariant #3 (profiles are rebuildable) paying for itself.

```ts
// backend/scripts/rebuild-profiles.ts
import prisma from "../src/lib/prisma";
import { EVENT_WEIGHTS } from "../src/utils/eventWeights";

async function main() {
  const events = await prisma.event.findMany();
  const totals = new Map<string, { tenantId: string; userId: string; category: string; score: number }>();

  for (const e of events) {
    const key = `${e.tenantId}|${e.userId}|${e.category}`;
    const weight = EVENT_WEIGHTS[e.eventType as keyof typeof EVENT_WEIGHTS] ?? 0;
    const row = totals.get(key) ?? { tenantId: e.tenantId, userId: e.userId, category: e.category, score: 0 };
    row.score += weight;
    totals.set(key, row);
  }

  await prisma.profile.deleteMany({});
  await prisma.profile.createMany({ data: [...totals.values()] });
}

main();
```

Order: add nullable `tenantId` → run rebuild → set NOT NULL → drop old unique → add composite uniques. This script becomes the V2 replay job.

### C.3 Five code changes

| File | Change |
|---|---|
| `profile.service.ts` | Signature `(tenantId, userId, category, eventType)`; upsert key `tenantId_userId_category`; use `{ increment: weight }` |
| `event.service.ts` | Pass `tenantId` through; **delete** the entity auto-upsert and its empty catch |
| `recommendation.service.ts` | `where: { tenantId, userId }` **and** `where: { tenantId, category: { in } }` |
| `entity.service.ts` | `getAllEntities(tenantId)` filters by tenant; writes use the composite key |
| `event.controllers.ts` | Stop reading tenant from body; take `req.tenantId` set by auth middleware |

### C.4 Exit test (must fail today, pass after V1.5)

Seed two tenants sharing `userId: "u1"` and `entityId: "prod_1"`. Assert:
1. Two separate `Profile` rows exist, one per tenant.
2. Tenant A's recommendations contain zero tenant B entities.
3. Tenant B tracking `prod_1` does not modify tenant A's `Entity` row.

---

## D. Verification log

| Item | Status |
|---|---|
| `utils/eventWeights.ts` exists with `{view:1, click:3, save:5, purchase:10}` | ✅ Confirmed |
| Controller filename is `event.controllers.ts` (plural) | ✅ Confirmed |
| `Profile` has no `tenantId` | ✅ Confirmed |
| `Entity` has `tenantId`, `entityId` globally unique | ✅ Confirmed |
| `profile.service.ts` imports `EVENT_WEIGHTS` from utils vs. redeclaring locally | ⬜ **Open** — if both exist, delete the local copy |