import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:3013",
    browserName: "chromium",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run start",
    url: "http://127.0.0.1:3013/api/health",
    reuseExistingServer: false,
    env: { PORT: "3013", DB_PATH: ":memory:", DEEPSEEK_API_KEY: "" },
  },
});
