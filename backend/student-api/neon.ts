import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    studentapi: {
      name: "معلمي السوداني - Student API",
      source: "src", // Directory entry discovery selects src/index.mjs and bundles it as the root index.mjs.
    },
  },
  branch: () => ({
    functions: {
      studentapi: { runtime: "nodejs24" },
    },
  }),
});
