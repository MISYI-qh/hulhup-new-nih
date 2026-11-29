import type { MetadataRoute } from 'next';
import { ORIGIN } from '@/lib/api';
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/', disallow: ['/login', '/recover', '/api/', '/_f/', '/phipop', '/admin', '/settings', '/notifications', '/me', '/new', '/sent', '/offline', '/streak'] }], sitemap: `${ORIGIN}/sitemap.xml`, host: ORIGIN };
}
