/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { domains: ["i.pravatar.cc"] },
  pageExtensions: ["ts", "tsx", "mdx"],
  // Trae 部署走 standalone 产物：Next 会把运行时依赖 trace 到 .next/standalone。
  output: "standalone",
  // 部署构建不被 lint 警告阻断（本地 dev 仍会提示）。
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
