import type { FastifyInstance } from "fastify";

export default async function reportsRoutes(app: FastifyInstance) {
  app.get("/reports/health", async () => ({ ok: true }));
}
