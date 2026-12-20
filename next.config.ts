import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    staleTimes: {
      dynamic: 60,
      static: 300,
    },
    optimizePackageImports: ["lucide-react", "recharts", "date-fns", "framer-motion"],
  },
};

export default nextConfig;
