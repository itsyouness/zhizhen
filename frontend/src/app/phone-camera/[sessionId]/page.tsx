import PhoneCameraClient from "@/components/candidate/PhoneCameraClient";

export default async function PhoneCameraPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return <PhoneCameraClient sessionId={sessionId} />;
}
