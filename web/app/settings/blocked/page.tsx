import type { Metadata } from 'next';
import { BlockedScreen } from '@/components/chatset';
export const metadata: Metadata = { title: 'Akun yang diblokir', robots: { index: false } };
export default function Page() { return <BlockedScreen />; }
