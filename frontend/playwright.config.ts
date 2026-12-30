import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";

const root = fileURLToPath(new URL("../", import.meta.url));
const python = `"${resolve(root, ".venv/Scripts/python.exe")}"`;
mkdirSync(resolve(root, ".runtime"), { recursive: true });
const database = resolve(root, ".runtime", `e2e-${Date.now()}.db`).replaceAll(
  "\\",
  "/",
);
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: "http://127.0.0.1:5175",
    channel: "msedge",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node e2e/model-server.mjs",
      url: "http://127.0.0.1:8004",
      reuseExistingServer: false,
    },
    {
      command: `${python} -m alembic upgrade head && ${python} -m uvicorn app.main:app --host 127.0.0.1 --port 8002`,
      cwd: resolve(root, "backend"),
      url: "http://127.0.0.1:8002/api/v1/health",
      env: {
        GEWULAB_DATABASE_URL: "sqlite:///" + database,
        LLM_BASE_URL: "http://127.0.0.1:8004/v1",
        LLM_API_KEY: "e2e-only",
        LLM_MODEL: "test-model",
      },
      reuseExistingServer: false,
    },
    {
      command:
        "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5175 --strictPort",
      url: "http://127.0.0.1:5175",
      env: { GEWULAB_API_TARGET: "http://127.0.0.1:8002" },
      reuseExistingServer: false,
    },
    {
      command: `${python} -m app.worker`,
      cwd: resolve(root, "backend"),
      url: "http://127.0.0.1:8002/api/v1/analysis/worker",
      env: {
        GEWULAB_DATABASE_URL: "sqlite:///" + database,
        LLM_BASE_URL: "http://127.0.0.1:8004/v1",
        LLM_API_KEY: "e2e-only",
        LLM_MODEL: "test-model",
      },
      reuseExistingServer: false,
    },
  ],
});
