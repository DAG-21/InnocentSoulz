import { ReportForm } from '../../components/ReportForm';

export const metadata = {
  title: 'Report an animal in need',
  description: 'Take a photo, share your location and alert nearby rescuers in one tap.',
};

export default function ReportPage() {
  return (
    <>
      <h1>Report an animal in need</h1>
      <p>
        Use this page at the scene. We need your camera and location so helpers can find the animal. Nothing is sent
        until you tap Send report.
      </p>
      <ReportForm />
    </>
  );
}
