import { createPlatformApp } from "./app.js";
import { env } from "./env.js";

const app = await createPlatformApp();
await app.listen({ host: env.host, port: env.port });
