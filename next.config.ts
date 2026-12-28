import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  reactStrictMode: true,
  webpack: (config, { isServer, webpack }) => {
    // Inline PixiJS v8 async renderer chunks into the main client bundle so
    // entering the arena requires zero lazy dynamic chunk fetches.
    if (!isServer) {
      config.plugins.push(
        new webpack.optimize.LimitChunkCountPlugin({
          maxChunks: 1,
        })
      );
    }
    return config;
  },
};

export default nextConfig;
