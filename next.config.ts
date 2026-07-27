import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // TypeScript 7 ships the Go compiler, not the JS compiler API Next expects.
  experimental: { useTypeScriptCli: true },
};

export default nextConfig;
