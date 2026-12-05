import prisma from "../lib/prisma";
import { startPollingWorker } from "../src/services/jobWorker.service";
import { multimodalJobHandlers } from "../src/services/multimodal.service";

const worker = startPollingWorker(multimodalJobHandlers, 2_000);

process.on("SIGINT", async () => {
  worker.stop();
  await prisma.$disconnect();
  process.exit(0);
});
