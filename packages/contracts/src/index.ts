export * from "./security.ts";
export * from "./rpc.ts";
export * from "./client.ts";
export * from "./desktop.ts";
export * from "./settings.ts";
export * from "./local.ts";

/** JSON contract used by the extension and proxy for image questions. */
export interface DescribeRequest {
  query: string;
  imageUrls: string[];
  websiteUrl?: string;
}

export interface DescribeResponse {
  message: { content: string };
}
