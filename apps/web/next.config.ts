import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // El monorepo tiene packages/core; se transpila si algún día la web lo importa.
  // Cuentas vive en Mi billetera desde la v0.10; los enlaces viejos siguen funcionando
  async redirects() { return [{ source: "/cuentas", destination: "/billetera", permanent: false }]; },
  transpilePackages: ["@lucabot/core"],
};

export default nextConfig;
