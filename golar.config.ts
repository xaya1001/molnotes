import { defineConfig } from "golar/unstable";
import "@golar/vue";

export default defineConfig({
  typecheck: {
    include: [
      "src/**/*.{ts,vue}",
      "shared/**/*.ts",
      "server/**/*.ts",
      "scripts/**/*.ts",
      "tests/**/*.ts",
      "toolbox/**/*.ts",
      "*.ts",
    ],
    exclude: ["tests/fixtures/**"],
  },
});
