import nodeBuild from "@prisma/composer/node"
import { compute } from "@prisma/composer-prisma-cloud"
import { dataContract, postgres } from "@prisma/composer-prisma-cloud/orm"
import type { Contract } from "./prisma/contract.js"
import contractJson from "./prisma/contract.json" with { type: "json" }

/**
 * The service declaration: the one doorway through which the running app
 * receives its database and its port. Pure data — importing it runs nothing.
 *
 * The emitted contract (src/prisma/contract.json, from prisma contract emit)
 * types both ends of the `db` dependency: this service's `deps` and the app
 * root's `postgres(...)` resource in module.mjs.
 */
export const appDb = dataContract<Contract>(contractJson)

export default compute({
  name: "api",
  deps: { db: postgres(appDb) },
  build: nodeBuild({
    module: import.meta.url,
    // The tsc build is a directory tree. At assembly the declaration loads
    // from dist/src/, which is the built tree itself.
    dir: ".",
    entry: "./index.js",
    // The tsc build leaves packages external (it does not bundle), so the
    // deploy traces dist/src/index.js and stages the installed packages it imports.
    dependencies: "external",
  }),
})
