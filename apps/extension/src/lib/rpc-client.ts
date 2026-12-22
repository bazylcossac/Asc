import { createRpcClient } from "@asc/contracts";

export const extensionRequest = createRpcClient((request, reply) => {
  chrome.runtime.sendMessage(request, (response: unknown) =>
    reply(response, chrome.runtime.lastError?.message),
  );
});
