import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "tmp/ui-report" }],
  ],
  outputDir: "tmp/ui-results",
  use: { baseURL: "http://127.0.0.1:4321", trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop",
      use: { browserName: "chromium", viewport: { width: 1440, height: 1000 } },
    },
    {
      name: "iphone",
      use: {
        ...devices["iPhone 13"],
        browserName: "chromium",
        deviceScaleFactor: 1,
      },
    },
    {
      name: "iphone-webkit",
      use: {
        ...devices["iPhone 13"],
        browserName: "webkit",
        deviceScaleFactor: 1,
      },
    },
  ],
  webServer: {
    command: "npm run preview:ui",
    url: "http://127.0.0.1:4321",
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
