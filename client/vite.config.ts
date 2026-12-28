import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
const target = `http://127.0.0.1:${process.env.FLEET_PORT || 4848}`;
export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: "fleet-shell",
      enforce: "post",
      generateBundle(_, bundle) {
        const assets = Object.keys(bundle)
          .filter((k) => k.startsWith("assets/"))
          .sort();
        const worker = readFileSync("sw.js", "utf8");
        const hash = createHash("sha256")
          .update(worker)
          .update(JSON.stringify(assets))
          .update(readFileSync("index.html"));
        for (const name of readdirSync("public").sort()) hash.update(readFileSync("public/" + name));
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source:
            'const cacheName="fleet-' +
            hash.digest("hex") +
            '";\nconst list=' +
            JSON.stringify(assets) +
            ";\n" +
            worker,
        });
      },
    },
  ],
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": { target }, "/ws": { target, ws: true } } },
});
