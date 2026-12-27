import type { MetadataRoute } from 'next';
import { ORIGIN } from '@/lib/api';

// Hanya halaman milik Hulhup. Profil dan postingan pengguna sengaja tidak didaftarkan.
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return ['', '/hups', '/jeyp', '/about', '/faq', '/policy', '/privacy', '/contact'].map((p) => ({ url: ORIGIN + p, lastModified: now }));
}
