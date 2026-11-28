// Placeholder: Task 7 replaces this with the real tracking page.
export const metadata = { title: 'Your report', robots: { index: false } };

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  await params;
  return (
    <>
      <h1>Thank you, your report was sent</h1>
      <p>Nearby helpers have been alerted. Keep this page&apos;s link to follow progress.</p>
    </>
  );
}
