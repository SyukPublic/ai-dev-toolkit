# Architecture

1. **Dependencies point inward.** Files in `domain/` import nothing from Fastify, Drizzle or another
   outer layer.
2. **Database access lives in repositories.** Routes and services do not call the Drizzle handle.
3. **Adapters are constructed in the composition root** (`server/src/platform/container.ts`). Services
   receive them. A service may construct the repository of its own module from `container.db`.
4. **Modules reach each other through the container facade**, never through another module's files.
