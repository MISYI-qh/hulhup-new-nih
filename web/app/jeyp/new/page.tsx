import type { Metadata } from 'next';
import { JeypCompose } from '@/components/jeypnew';
export const metadata: Metadata = { title: 'Album Jeyp baru', robots: { index: false } };
export default function Page() { return <JeypCompose />; }
