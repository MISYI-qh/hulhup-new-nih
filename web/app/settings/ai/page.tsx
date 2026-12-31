import type { Metadata } from 'next';
import { AiScreen } from '@/components/aiset';
export const metadata: Metadata = { title: 'AI ddouq', robots: { index: false } };
export default function Page() { return <AiScreen />; }
