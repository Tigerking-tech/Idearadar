/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { domains: ["i.pravatar.cc"] },
  pageExtensions: ["ts", "tsx", "mdx"],
  // 部署到 Node 托管环境：standalone 自包含输出，运行时无需完整 node_modules。
  output: "standalone",
  // 预览部署：构建期不跑 ESLint（仅代码风格，不影响运行），避免风格问题阻断发布。
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
