import { auth } from "@/utils/auth-server";
import { toNextJsHandler } from "better-auth/next-js";
import { handleAuthenticationRequest } from "@/utils/auth-handler";

const handlers = toNextJsHandler(auth);
export const GET = (request: Request) =>
  handleAuthenticationRequest(request, handlers.GET);
export const POST = (request: Request) =>
  handleAuthenticationRequest(request, handlers.POST);
