/** @type {import('next').NextConfig} */
const nextConfig = {
  // exceljs is a Node library; keep it out of the bundler and load it at runtime on the server.
  serverExternalPackages: ['exceljs'],
};

export default nextConfig;
