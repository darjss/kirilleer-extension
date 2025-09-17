import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import webExtension, { readJsonFile } from "vite-plugin-web-extension";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
  const browserEnv = process.env.BROWSER?.toLowerCase();
  const browser = browserEnv === "firefox" ? "firefox" : "chrome";

  function setDeep(target: any, path: string, value: unknown) {
    const parts = path.split(".");
    let cur = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      cur[p] ??= {};
      cur = cur[p];
    }
    cur[parts[parts.length - 1]] = value;
  }

  function resolveConditionalKeys(obj: any, target: "chrome" | "firefox"): any {
    if (Array.isArray(obj)) {
      return obj.map((v) =>
        v && typeof v === "object" ? resolveConditionalKeys(v, target) : v
      );
    }
    if (obj && typeof obj === "object") {
      const out: any = {};
      for (const [rawKey, val] of Object.entries(obj)) {
        const key = String(rawKey);
        const m = key.match(/^\{\{(chrome|firefox)\}\}\.(.+)$/);
        const nextVal = val && typeof val === "object" ? resolveConditionalKeys(val, target) : val;
        if (m) {
          const [, scope, rest] = m as unknown as [string, "chrome" | "firefox", string];
          if (scope === target) setDeep(out, rest, nextVal);
        } else {
          out[key] = nextVal;
        }
      }
      return out;
    }
    return obj;
  }

  function generateManifest() {
    const manifest = readJsonFile("src/manifest.json");
    const pkg = readJsonFile("package.json");
    const resolved = resolveConditionalKeys(manifest, browser);
    return {
      name: pkg.name,
      description: pkg.description,
      version: pkg.version,
      ...resolved,
    }
  }

  return {
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: {
      outDir: browser === "firefox" ? "dist-firefox" : "dist",
    },
    esbuild: {
      charset: "ascii",
    },
    plugins: [
      solid(),
      webExtension({
        manifest: generateManifest,
        watchFilePaths: ["package.json", "manifest.json"],
        additionalInputs: ["src/injected.ts"],
      }),
    ],
  }
});
