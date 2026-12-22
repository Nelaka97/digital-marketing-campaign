import type { NextConfig } from "next";

// Every page shows live leads, so nothing is cached or prerendered.
const nextConfig: NextConfig = { poweredByHeader: false };

export default nextConfig;
