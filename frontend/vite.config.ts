import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  build: {rollupOptions: {input: {app:"index.html",designCode:"design-code.html"}}},
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/719/api": "http://127.0.0.1:8091",
      "/719/editor": "http://127.0.0.1:8091",
      "/api/ssp": "http://127.0.0.1:8091",
      "/api": "http://127.0.0.1:8090",
      "/health": "http://127.0.0.1:8090",
    },
  },
});
