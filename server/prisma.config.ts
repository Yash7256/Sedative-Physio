import "dotenv/config";
import {
  defineConfig as orm,
  postgres17,
  postgresDriver,
  prisma7Schema,
} from "@prisma/orm-postgres/config";
import { definePrismaConfig } from "prisma/config";

export default definePrismaConfig({
  orm: orm({
    contract: prisma7Schema("prisma/schema.prisma", {
      requiredCapabilities: [...postgres17, ...postgresDriver],
    }),
    output: "src/prisma",
  }),
});
