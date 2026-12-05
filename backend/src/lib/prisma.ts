import "dotenv/config";
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool, type PoolConfig } from "pg";

function buildSslConfig(): PoolConfig["ssl"] {
  const caCert = process.env.DATABASE_CA_CERT;
  if (caCert) {
    const ca = fs.existsSync(caCert) ? fs.readFileSync(caCert, "utf8") : caCert;
    return { rejectUnauthorized: true, ca };
  }

  // Default to strict TLS verification; only allow opt-out when explicitly configured.
  const rejectUnauthorized = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false";
  return { rejectUnauthorized };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: buildSslConfig(),
  max: 20,
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

export default prisma;
