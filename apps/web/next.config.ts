import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The API runs on its own origin; the browser calls it directly.
  // (Same-origin rewrites are an alternative for single-domain deploys.)
  output: 'standalone',
};

export default nextConfig;
