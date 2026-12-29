import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    studentapi: {
      name: "معلمي السوداني - Student API",
      source: "src/index.mjs",
    },
  },
  branch: () => ({
    functions: {
      studentapi: { runtime: "nodejs24" },
    },
  }),
});
