import { defineConfig } from "@playwright/test";

const baseURL = process.env.CRYPCHAT_TEST_URL ?? "http://127.0.0.1:4173";
const target = new URL(baseURL);
if (
  target.hostname !== "127.0.0.1" ||
  target.protocol !== "http:" ||
  !target.port
)
  throw Error(
    "Choose a local HTTP test URL on 127.0.0.1 with an explicit port.",
  );
export default defineConfig({
  testDir: "tests",
  use: { baseURL, channel: "chrome" },
  webServer: {
    command: `npm run preview -- --strictPort --host 127.0.0.1 --port ${target.port}`,
    url: baseURL,
    reuseExistingServer: true,
  },
});
