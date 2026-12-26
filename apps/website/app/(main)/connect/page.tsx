import { Suspense } from "react";
import { parsePairingRequest } from "@asc/contracts";
import AuthScreen from "@/components/AuthScreen/AuthScreen";
import { T } from "@/lang/LanguageProvider";
import ConnectMain from "@/features/Connect/components/ConnectMain";
import { readProvider } from "@/utils/sign-in-methods";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function ConnectionRequest({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  // The provider picked in Asc Desktop is only a hint and not part of the request.
  const { provider, ...params } = await searchParams;
  const hasRequest = Object.keys(params).length > 0;
  const request = hasRequest ? parsePairingRequest(params) : undefined;
  return (
    <ConnectMain
      request={request}
      invalidRequest={hasRequest && !request}
      provider={readProvider(provider)}
    />
  );
}

export default function ConnectPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <AuthScreen>
      <Suspense fallback={<p><T>Loading connection…</T></p>}>
        <ConnectionRequest searchParams={searchParams} />
      </Suspense>
    </AuthScreen>
  );
}
