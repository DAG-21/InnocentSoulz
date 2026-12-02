import { redirect } from 'next/navigation';

// Reporting now happens in a modal over the map. Keep old links and the no-JS fallback working.
export default function ReportPage() {
  redirect('/?report=1');
}
