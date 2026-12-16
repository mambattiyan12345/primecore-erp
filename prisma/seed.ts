import { PrismaClient } from "@prisma/client";
import { seedDemoOrganization } from "../src/lib/erp/demo-seed";

const prisma = new PrismaClient();

async function main() {
  const result = await seedDemoOrganization(prisma);
  console.log(`Seeded PrimeCore ERP demo organization: ${JSON.stringify(result)}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
