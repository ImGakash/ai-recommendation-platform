import prisma from "../lib/prisma";
import { mineAllTenants } from "../src/services/mining.service";

mineAllTenants()
  .then(async (results) => {
    console.log("Session mining complete:", JSON.stringify(results));
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
