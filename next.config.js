/** @type {import('next').NextConfig} */
const nextConfig = {
  webpack: (config) => {
    // face-api.js mengandalkan beberapa modul node yang tidak dipakai di browser
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      encoding: false,
    };
    return config;
  },
   allowedDevOrigins: ['192.168.18.6'],
};

module.exports = nextConfig;
