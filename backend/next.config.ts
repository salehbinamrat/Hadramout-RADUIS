import type { NextConfig } from 'next'
import path from 'path'
import { buildApiCorsHeaders } from './src/lib/cors-policy'

const nextConfig: NextConfig = {
  output: 'standalone',
  // Skip TS type-checking during build (same as frontend)
  typescript: {
    ignoreBuildErrors: true,
  },
  images: { unoptimized: true },
  // Node.js-only packages used in API routes
  serverExternalPackages: ['node-routeros', 'iconv-lite', 'source-map-support', 'ssh2', 'cpu-features', 'sshcrypto'],
  // Fix workspace root detection issue in pnpm monorepo
  turbopack: {
    root: path.resolve(__dirname, '..'),
  },
  experimental: {
    workerThreads: false,
    cpus: 1,
  },
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  compress: true,
  // CORS — one explicitly trusted origin, never a credentialed wildcard
  async headers() {
    return [
      {
        source: '/api/:path*',
        headers: buildApiCorsHeaders(),
      },
    ]
  },
}

export default nextConfig
