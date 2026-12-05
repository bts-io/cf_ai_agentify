import { applyD1Migrations, env } from "cloudflare:test";
import type { ProvidedEnv } from "./env";

await applyD1Migrations(env.DB, (env as ProvidedEnv).TEST_MIGRATIONS);
