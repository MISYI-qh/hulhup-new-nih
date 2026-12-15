import type { Metadata } from 'next';
import { AdminScreen } from '@/components/admin';

export const metadata: Metadata = { title: 'Admin — Hulhup', robots: { index: false, follow: false } };

export default function Admin() { return <AdminScreen />; }
