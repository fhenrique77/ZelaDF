import { defineConfig } from "vite"

import react from "@vitejs/plugin-react"

import tailwindcss from "@tailwindcss/vite"

import { fileURLToPath } from "node:url"

// Android/Capacitor serves the bundle without response headers, so the
// packaged HTML needs its own CSP. It mirrors the vercel.json header policy
// minus frame-ancestors, which browsers ignore in a meta element; on the web
// both policies apply and their intersection is the header policy itself.
// Build-only: the dev server injects an inline React Refresh preamble that
// script-src 'self' would block. e2e/security-headers.mjs asserts this stays
// in parity with vercel.json.
const META_CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-src https://challenges.cloudflare.com; form-action 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://tile.openstreetmap.org https://images.unsplash.com; connect-src 'self' https://challenges.cloudflare.com https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org https://zeladf-api-staging.vercel.app"

const DEV_META_CSP =
  '<meta http-equiv="Content-Security-Policy" content="img-src \'self\' data: blob: https://tile.openstreetmap.org https://images.unsplash.com" />'

const metaCsp = {
  name: "zeladf-meta-csp",

  apply: "build" as const,

  transformIndexHtml(html: string) {
    if (!html.includes(DEV_META_CSP))
      throw new Error(
        "index.html meta CSP placeholder not found; update vite.config.ts",
      )

    return html.replace(
      DEV_META_CSP,
      `<meta http-equiv="Content-Security-Policy" content="${META_CSP}" />`,
    )
  },
}

export default defineConfig({
  base: "./",

  plugins: [react(), tailwindcss(), metaCsp],

  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },

  server: {
    host: "0.0.0.0",

    port: parseInt(process.env.PORT || "8443"),

    strictPort: true,
  },

  preview: {
    host: "0.0.0.0",

    port: parseInt(process.env.PORT || "8443"),
  },
})
