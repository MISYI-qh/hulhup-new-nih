import type { Metadata } from 'next';
import { TextScreen } from '@/components/screens3';
export const metadata: Metadata = { title: 'Kontak', description: 'Hubungi Hulhup: pertanyaan, bantuan akun, dan pelaporan konten atau pelanggaran hak cipta.', alternates: { canonical: '/contact' } };
export default function Page() { return <TextScreen k="contact" />; }
