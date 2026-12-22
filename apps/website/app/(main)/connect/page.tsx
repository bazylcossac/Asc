import { Suspense } from "react";
import { parsePairingRequest } from "@asc/contracts";
import ConnectMain from "@/features/Connect/components/ConnectMain";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function ConnectionRequest({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const hasRequest = Object.keys(params).length > 0;
  const request = hasRequest ? parsePairingRequest(params) : undefined;
  return (
    <ConnectMain request={request} invalidRequest={hasRequest && !request} />
  );
}

export default function ConnectPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <section className="w-full max-w-lg rounded-2xl border border-gray-800 bg-gray-900/50 p-8 text-center">
        <Suspense fallback={<p>Loading connection…</p>}>
          <ConnectionRequest searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}
