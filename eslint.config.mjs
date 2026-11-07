import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // 客户端页面在挂载后请求接口，setState 发生在异步回调里。
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/exhaustive-deps": "off",
    },
  },
  globalIgnores([
    ".tools/**",
    "src/generated/**",
    "data/**",
    "coverage/**",
    "backups/**",
    ".next/**",
    "next-env.d.ts",
  ]),
]);
