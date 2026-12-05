# AI Recommendation & Personalization Platform

A domain-agnostic personalization backend and thin TypeScript SDK. Applications track user interactions through a four-method SDK (`init`, `identifyUser`, `trackEvent`, `getRecommendations`); the backend persists an append-only event log, maintains atomically updated per-tenant, per-user category profiles in PostgreSQL, and serves tenant-scoped catalog recommendations.

## Workspace Layout

```
Ai-platform/
├── packages/shared/   # @ai-platform/shared — Zod schemas & TypeScript contracts
├── backend/           # Express + Prisma 7 + PostgreSQL API
├── SDK/               # ai-recommendation-sdk — thin Node.js (>=18) client
├── examples/          # node-consumer.ts external consumer example
└── http/              # v1.http REST collection
```

## Quickstart

1. **Install dependencies & build:**
   ```bash
   npm install
   npm run build
   ```

2. **Configure environment:**
   Copy `backend/.env.example` to `backend/.env` and set `DATABASE_URL`.

3. **Apply migrations & seed:**
   ```bash
   cd backend
   npx prisma migrate deploy
   npx tsx prisma/seed.ts
   ```

4. **Start the server:**
   ```bash
   npm run start --workspace=backend
   ```

5. **Run the example consumer:**
   ```bash
   npx tsx examples/node-consumer.ts
   ```

## Tests

```bash
npm test
```
