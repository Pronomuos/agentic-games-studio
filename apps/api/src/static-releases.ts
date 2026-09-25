import fastifyStatic from "@fastify/static";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { env } from "./env.js";

export function getLocalReleasesRoot(): string {
  return join(process.cwd(), "../../data/releases");
}

export async function registerStaticReleases(app: FastifyInstance) {
  const root = getLocalReleasesRoot();
  mkdirSync(root, { recursive: true });
  await app.register(fastifyStatic, {
    root,
    prefix: "/static/releases/",
    decorateReply: false,
  });
  app.log.info(`Serving local releases from ${root} (${env.r2PublicBase})`);
}
