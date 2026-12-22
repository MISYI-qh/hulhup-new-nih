import type { Metadata } from 'next';
import { HomeScreen } from '@/components/home';

export const metadata: Metadata = { title: 'Pesan', robots: { index: false, follow: false } };
export default function Page() { return <HomeScreen mode0={4} />; }
