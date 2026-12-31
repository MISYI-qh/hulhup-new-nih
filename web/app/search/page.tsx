import type { Metadata } from 'next';
import { BanGate } from '@/components/banned';
import { SearchScreen } from '@/components/screens1';
export const metadata: Metadata = { title: 'Cari', alternates: { canonical: '/search' } };
export default function Page() { return <BanGate><SearchScreen /></BanGate>; }
