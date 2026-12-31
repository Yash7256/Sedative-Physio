import { appRoot } from "@prisma/composer";
import { variable } from "@prisma/composer-prisma-cloud";
import { postgres } from "@prisma/composer-prisma-cloud/orm";
import api, { appData } from "./server/service.js";

export default appRoot("sedative-physio", ({ provision }) => {
  const db = provision(
    postgres({
      name: "db",
      contract: appData,
      config: "./server/prisma.config.ts",
      // Every deploy migrates the database to the contract this commit emits.
      targetRef: "@contract",
    }),
  );

  // Values only the user has. Each is listed in the pull request with its
  // comment so it can be set on the project before merging.
  const clerkPublishableKey = provision(variable({ name: "CLERK_PUBLISHABLE_KEY" })); // Verifies Clerk session tokens on the server.
  const clerkSecretKey = provision(variable.secret({ name: "CLERK_SECRET_KEY" })); // Calls the Clerk backend API.
  const clerkWebhookSecret = provision(variable.secret({ name: "CLERK_WEBHOOK_SECRET" })); // Verifies Clerk webhook signatures.

  provision(api, {
    deps: { db },
    input: { clerkPublishableKey, clerkSecretKey, clerkWebhookSecret },
  });
});
