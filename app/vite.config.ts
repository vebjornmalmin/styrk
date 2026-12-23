import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// The Worker serves the built files itself (see scripts/embed.mjs), so names are fixed.
export default defineConfig({
  root: "web",
  plugins: [preact()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    target: "es2020",
    modulePreload: false,
    // Native imports suffice for the two lazy JS modules. Keep shared code in app.js for offline use.
    lib: { entry: "index.html", formats: ["es"] },
    rollupOptions: {
      preserveEntrySignatures: false,
      output: {
        minify: true,
        comments: false,
        entryFileNames: "app.js",
        chunkFileNames: "app-[name].js",
        assetFileNames: (info) => (info.names?.[0]?.endsWith(".css") ? "app.css" : "[name][extname]"),
      },
    },
  },
});
