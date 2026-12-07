// SPDX-License-Identifier: MIT
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "conformance/test/**/*.test.ts", "adapters/*/test/**/*.test.ts", "site/test/**/*.test.ts"],
    environment: "node",
  },
});
