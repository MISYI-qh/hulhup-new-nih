import type { Metadata } from 'next';
import { ChatPwScreen } from '@/components/chatkey';
export const metadata: Metadata = { title: 'Ganti kata sandi chat', robots: { index: false } };
export default function Page() { return <ChatPwScreen />; }
