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
  // Phase 10b + I8: standard security headers, plus a Content-Security-Policy in
  // REPORT-ONLY mode. Report-only blocks NOTHING — the browser only reports what
  // WOULD be blocked (to /api/csp-report and the console), so we can watch for a
  // while and tune the policy before ever enforcing it. Enforcing (switching the
  // header name to 'Content-Security-Policy') is a later, separate step.
  async headers() {
    const csp = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self'",
      // Next.js ships small inline bootstrap scripts; 'unsafe-inline'/'unsafe-eval'
      // keep them working while we are only REPORTING.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https:",
      "form-action 'self'",
      "report-uri /api/csp-report",
    ].join('; ');
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'Content-Security-Policy-Report-Only', value: csp },
        ],
      },
    ];
  },
  // #8: serve the client portal at portal.techinfigo.com. Only requests whose host is
  // the subdomain are rewritten (/ -> /portal); every other host is untouched, so this
  // is a no-op until the domain is assigned to this project in Vercel.
  async rewrites() {
    return {
      // beforeFiles runs before filesystem routes, so "/" on the subdomain maps to the
      // portal instead of the marketing home page. Other hosts are untouched.
      beforeFiles: [
        {
          source: '/',
          has: [{ type: 'host', value: 'portal.techinfigo.com' }],
          destination: '/portal',
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async redirects() {
    return [
      // #8 step 4: old /portal link now lives at portal.techinfigo.com. Only redirects on
      // the www host (never on the subdomain, so no loop). Temporary (307) = reversible.
      {
        source: '/portal',
        has: [{ type: 'host', value: 'www.techinfigo.com' }],
        destination: 'https://portal.techinfigo.com',
        permanent: false,
      },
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
