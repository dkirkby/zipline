import { defineConfig } from "vite";

// Multi-page demo: `vite build demo` emits both index.html and weights.html.
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        index: new URL("./index.html", import.meta.url).pathname,
        weights: new URL("./weights.html", import.meta.url).pathname,
      },
    },
  },
});
