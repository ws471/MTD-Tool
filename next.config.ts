import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Scan routes need the raised Vercel Pro maxDuration (section 3 of the brief).
  // Configured per-route via `export const maxDuration` in each route handler,
  // since Next.js does not support a global default for this.
};

export default nextConfig;
