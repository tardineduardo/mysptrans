import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const apiUrl = process.env.AUTH_API_URL?.replace(/\/+$/, '');

const nextConfig: NextConfig =
{
  outputFileTracingRoot: webRoot,
  turbopack: { root: webRoot },

  async rewrites()
  {
    const beforeFiles = [];

    if (apiUrl)
    {
      beforeFiles.push(
      {
        source: '/api/auth/:path*',
        destination: `${apiUrl}/api/auth/:path*`,
      });
    }

    return { beforeFiles };
  },
};

export default nextConfig;

