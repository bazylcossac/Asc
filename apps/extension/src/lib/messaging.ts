import {
  RPC,
  type DescribeRequest,
  type DescribeResponse,
} from "@asc/contracts";
import { extensionRequest } from "./rpc-client";

/** Only the operations exposed by the service worker are available to content UI. */
export const api = {
  describe: (body: DescribeRequest): Promise<DescribeResponse> =>
    extensionRequest(RPC.DESCRIBE, body),
  maintenance: () => extensionRequest(RPC.MAINTENANCE),
};
