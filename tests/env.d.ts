import type { D1Migration } from "cloudflare:test";

export interface ProvidedEnv extends Env {
  TEST_MIGRATIONS: D1Migration[];
}
