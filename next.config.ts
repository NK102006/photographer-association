import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // Vercel rejects request bodies above about 4.5 MB, so stay below that everywhere.
    serverActions: { bodySizeLimit: "4mb" },
  },
  async redirects() {
    // This page was split in two; old links and bookmarks still lead somewhere useful.
    return [{ source: "/requirements/mine", destination: "/requirements/posts", permanent: false }];
  },
  async headers() {
    // The Content-Security-Policy is set per request in src/proxy.ts because it needs a nonce.
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
