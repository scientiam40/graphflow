import {defineConfig} from "@playwright/test";

const python = process.env.GRAPHFLOW_TEST_PYTHON || (process.platform === "win32" ? "../.venv/Scripts/python.exe" : "../.venv/bin/python");
export default defineConfig({
  snapshotPathTemplate:`{testDir}/visual/${process.platform}/{arg}{ext}`,
  testDir: "./e2e",
  workers: 1,
  timeout: 90_000,
  expect: {timeout: 15_000},
  forbidOnly: !!process.env.CI,
  retries: 0,
  outputDir: "../.runtime/ui-test-results",
  reporter: "list",
  use: {baseURL: "http://127.0.0.1:8112", browserName: "chromium", trace: "retain-on-failure", screenshot: "only-on-failure"},
  webServer: {command: `"${python}" ../scripts/ui_test_server.py`, url: "http://127.0.0.1:8112/api/ssp/auth-config", timeout: 180_000, reuseExistingServer: false},
});
