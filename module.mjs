import { appRoot } from "@prisma/composer"
import { postgres } from "@prisma/composer-prisma-cloud/orm"
import service, { appDb } from "./server/dist/src/service.mjs"

/**
 * The app root: the whole Composer app. Its name decides which project on
 * Prisma Cloud this deploys to.
 */
export default appRoot("Sedative-Physio", ({ provision }) => {
  const db = provision(
    postgres({
      name: "db",
      contract: appDb,
      config: "./server/prisma.config.ts",
      // Every deploy migrates the database to the contract this commit emits.
      targetRef: "@contract",
    }),
  )

  provision(service, { deps: { db } })
})
