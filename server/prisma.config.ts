import "dotenv/config";
import { definePrismaConfig } from "prisma/config";
import {
  defineConfig as ormConfig,
  prisma7Schema,
  postgres17,
  postgresDriver,
} from "@prisma/orm-postgres/config";

export default definePrismaConfig({
  orm: ormConfig({
    // The same schema as before, read by Prisma 8 during the adoption.
    contract: prisma7Schema("prisma/schema.prisma", {
      requiredCapabilities: [...postgres17, ...postgresDriver],
    }),
    output: "src/prisma",
    db: { connection: process.env["DATABASE_URL"]! },
  }),
});
