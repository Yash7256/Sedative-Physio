import { appRoot } from "@prisma/composer";
import { postgres } from "@prisma/composer-prisma-cloud/orm";
import api, { appData } from "./server/service.js";

export default appRoot("Sedative-Physio", ({ provision }) => {
  const db = provision(
    postgres({
      name: "db",
      contract: appData,
      config: "./server/prisma.config.ts",
      // Every deploy migrates the database to the contract this commit emits.
      targetRef: "@contract",
    }),
  );

  provision(api, { deps: { db } });
});
