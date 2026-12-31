import { compute } from "@prisma/composer-prisma-cloud"
import nodeBuild from "@prisma/composer/node"
import { type } from "arktype"
import { field, secretString } from "@prisma/composer/arktype"
import { dataContract, postgres } from "@prisma/composer-prisma-cloud/orm"
import contractJson from "./src/prisma/contract.json" with { type: "json" }
import type { Contract } from "./src/prisma/contract.js"

/**
 * The data contract `prisma contract emit` writes (see server/prisma.config.ts,
 * which reads prisma/schema.prisma). The same value declares both the
 * database resource (module.mjs) and this service's dependency on it.
 */
export const appData = dataContract<Contract>(contractJson)

/**
 * Values only the user has. module.mjs declares each as a platform variable
 * and binds its value here. Every field is optional: a variable left unset
 * on the platform leaves the field out, and the app still starts (the
 * Clerk-gated routes fail per request until the value is set, as they do
 * without a local .env). No field may transform its input: a schema morph
 * would copy a bound secret and lose its value.
 */
const input = type({
  "clerkPublishableKey?": field(type("string")),
  "clerkSecretKey?": secretString(),
  "clerkWebhookSecret?": secretString(),
})

/**
 * The service declaration. The runtime entry imports this file to read its
 * database binding (`service.load()`), so the declaration must be part of the
 * build output: tsc compiles it into dist/service.js beside the app.
 *
 * The build leaves the installed packages external (tsc does not bundle), so
 * the deploy traces the entry and stages the packages it imports. `dir` names
 * the built tree that ships verbatim, `public/` (the static client build)
 * included.
 */
const api = compute({
  name: "api",
  deps: { db: postgres(appData) },
  input,
  build: nodeBuild({
    module: import.meta.url,
    dir: "./dist",
    entry: "./src/index.js",
    dependencies: "external",
  }),
})

export default api
