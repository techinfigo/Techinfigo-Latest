import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  // Phase 10b: standard security headers (no strict CSP yet — that needs separate testing).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/agra-landing',
        destination: '/digital-marketing-agency-agra',
        permanent: true,
      },
      // Merged into one plain-language "How We Work" page.
      { source: '/system', destination: '/how-it-works', permanent: true },
      { source: '/profit-breakdown', destination: '/how-it-works', permanent: true },
      // Old service pages -> the plain-language services (lib/services.ts).
      { source: '/services/performance-ads', destination: '/services/ads', permanent: true },
      { source: '/services/cro', destination: '/services/website', permanent: true },
      { source: '/services/retention', destination: '/services/d2c', permanent: true },
      { source: '/services/automation', destination: '/services/d2c', permanent: true },
      { source: '/services/creative', destination: '/services/social-media', permanent: true },
      { source: '/services/influencer', destination: '/services/social-media', permanent: true },
    ];
  },
};

export default nextConfig;
