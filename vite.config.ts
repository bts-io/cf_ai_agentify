import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    cloudflare({
      configPath: "./wrangler.jsonc",
      remoteBindings: false,
      viteEnvironment: { name: "ssr" },
    }),
    tanstackStart({
      srcDirectory: "src/app",
      server: { entry: "../worker/index.ts" },
    }),
    react(),
    tailwindcss(),
  ],
  build: {
    sourcemap: true,
  },
});
