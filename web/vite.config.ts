import { defineConfig } from "vite";

const headers = {
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; worker-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self'; style-src 'self'",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

export default defineConfig({
  worker: { format: "es" },
  server: {
    headers: {
      ...headers,
      "Content-Security-Policy":
        headers["Content-Security-Policy"] + " 'unsafe-inline'",
    },
  },
  preview: { headers },
});
