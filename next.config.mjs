/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { domains: ["i.pravatar.cc"] },
  pageExtensions: ["ts", "tsx", "mdx"],
  output: "standalone",
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
