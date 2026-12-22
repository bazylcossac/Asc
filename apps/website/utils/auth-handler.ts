/** Preserve Better Auth responses/cookies; redact exceptions outside its handler. */
export async function handleAuthenticationRequest(
  request: Request,
  handler: (request: Request) => Promise<Response>,
): Promise<Response> {
  try {
    const response = await handler(request);
    if (response.status < 500) return response;
  } catch {
    // Same public response for thrown infrastructure errors and upstream 5xx.
  }
  return Response.json(
    { message: "Sign-in is temporarily unavailable. Please retry." },
    {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "30" },
    },
  );
}
