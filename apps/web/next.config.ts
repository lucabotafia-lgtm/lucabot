import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // El monorepo tiene packages/core; se transpila si algún día la web lo importa.
  transpilePackages: ["@lucabot/core"],
};

export default nextConfig;
