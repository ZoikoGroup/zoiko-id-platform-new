import { zoikoNextConfig } from "@zoiko/config/next";

// The Operator Console lives under /operator on the same host as the customer console (https://id.<domain>/operator/sign-in), not on its own hostname.
// `basePath` must equal BASE_PATH in src/lib/base-path.ts. The two redirects keep the old root addresses (and the dev port) working.
export default zoikoNextConfig({
  extra: {
    basePath: "/operator",
    async redirects() {
      return [
        { source: "/", destination: "/operator", basePath: false, permanent: false },
        { source: "/sign-in", destination: "/operator/sign-in", basePath: false, permanent: false },
      ];
    },
  },
});
