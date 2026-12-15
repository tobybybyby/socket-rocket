import type { NextConfig } from "next";

// Cache Components is left off: every screen reads live operational data.
const nextConfig: NextConfig = {
  // Room for a quality-inspection photo (limit enforced again in the action).
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
  // Exceptions recorded by earlier versions point here.
  redirects: async () => [{ source: "/inbound/yard", destination: "/yard", permanent: false }],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
