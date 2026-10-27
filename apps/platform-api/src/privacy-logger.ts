import type { FastifyInstance } from "fastify";

// Route templates only: actual URLs may contain signed preview tokens or OAuth codes.
export const privacyLogger = {
  redact: ["req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie", "body", "email", "token", "password"],
  serializers: {
    req(request: { method?: string; routeOptions?: { url?: string } }) {
      return { method: request.method, route: request.routeOptions?.url ?? "unmatched" };
    },
    err(error: { name?: string; code?: string }) {
      return { type: error.name ?? "Error", message: "request_failed", stack: "", code: /^[A-Z_0-9]{1,60}$/.test(error.code ?? "") ? error.code : "request_failed" };
    },
  },
};

export function installPrivacyErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error, request, reply) => {
    const candidate = Number((error as { statusCode?: number }).statusCode);
    const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
    if (status >= 500) request.log.error({ err: error }, "request_failed");
    const code = String((error as { code?: string }).code ?? "");
    return reply.code(status).send({ error: status < 500 && /^[A-Z_0-9]{1,60}$/.test(code) ? code : "request_failed" });
  });
}
