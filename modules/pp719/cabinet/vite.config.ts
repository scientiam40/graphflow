import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  base: "/719/",
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    proxy: { "/719/api": { target: "http://127.0.0.1:8000", rewrite: (path) => path.slice(4) } },
  },
});
