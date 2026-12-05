import { createHash } from "node:crypto";
import prisma from "../src/lib/prisma";
import { processEvent } from "../src/services/event.service";
import { bulkUpsertEntities } from "../src/services/entity.service";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

async function main() {
  const devApiKey = "ak_live_seed_edtech_001";
  const musicApiKey = "ak_live_seed_music_002";

  const edtechTenant = await prisma.tenant.upsert({
    where: { apiKeyHash: sha256(devApiKey) },
    update: { name: "EdTech Seed Tenant" },
    create: {
      name: "EdTech Seed Tenant",
      apiKeyHash: sha256(devApiKey),
    },
  });

  const musicTenant = await prisma.tenant.upsert({
    where: { apiKeyHash: sha256(musicApiKey) },
    update: { name: "Music Seed Tenant" },
    create: {
      name: "Music Seed Tenant",
      apiKeyHash: sha256(musicApiKey),
    },
  });

  await bulkUpsertEntities(edtechTenant.id, [
    { entityId: "docker-course", title: "Docker Mastery", category: "devops" },
    { entityId: "k8s-course", title: "Kubernetes in Practice", category: "devops" },
    { entityId: "terraform-course", title: "Terraform Zero to Hero", category: "devops" },
    { entityId: "react-course", title: "Modern React Architecture", category: "frontend" },
    { entityId: "ts-course", title: "TypeScript Deep Dive", category: "frontend" },
    { entityId: "css-course", title: "CSS Layout Systems", category: "frontend" },
    { entityId: "node-course", title: "Node.js Complete Guide", category: "backend" },
    { entityId: "pg-course", title: "PostgreSQL Internals", category: "backend" },
  ]);

  await bulkUpsertEntities(musicTenant.id, [
    { entityId: "song-1", title: "Midnight Synth", category: "electronic" },
    { entityId: "song-2", title: "Lo-Fi Study Beats", category: "electronic" },
    { entityId: "song-3", title: "Acoustic Morning", category: "acoustic" },
    { entityId: "song-4", title: "Jazz Quartet Live", category: "jazz" },
  ]);

  await processEvent(edtechTenant.id, {
    userId: "userA",
    eventType: "purchase",
    entityId: "docker-course",
    category: "devops",
  });
  await processEvent(edtechTenant.id, {
    userId: "userA",
    eventType: "click",
    entityId: "k8s-course",
    category: "devops",
  });
  await processEvent(edtechTenant.id, {
    userId: "userB",
    eventType: "save",
    entityId: "react-course",
    category: "frontend",
  });

  console.log("Seed complete.");
  console.log(`EdTech API Key: ${devApiKey}`);
  console.log(`Music API Key:  ${musicApiKey}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
