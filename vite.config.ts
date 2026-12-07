import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// StudyUp — 纯 SPA，无 SSR、无后端。
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // 把大依赖拆成独立 chunk，首屏只加载核心
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          db: ["dexie"],
        },
      },
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
