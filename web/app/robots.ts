import type { MetadataRoute } from 'next';
import { ORIGIN } from '@/lib/api';
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/', disallow: ['/login', '/recover', '/api/', '/_f/', '/ddouq', '/settings', '/notifications', '/me', '/new', '/sent', '/chat', '/calls', '/offline', '/streak'] }], sitemap: `${ORIGIN}/sitemap.xml`, host: ORIGIN };
}
