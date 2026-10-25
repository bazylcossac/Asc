import { useMutation } from "@tanstack/react-query";
import { api } from "../../../lib/messaging";

type DescribeParams = {
  query: string;
  dataUrl: string | undefined;
};

const getDescription = async ({ query, dataUrl }: DescribeParams) => {
  console.log("[useFormQuery] getDescription called with:", {
    query: query?.substring(0, 50),
    hasDataUrl: !!dataUrl,
  });

  if (!dataUrl) {
    throw new Error("No data URL provided");
  }

  console.log("[useFormQuery] Captured image (click to view):", dataUrl);

  const data = await api.post("/openrouter/describe", { dataUrl, query });
  return data;
};

export const useDescribeMutation = () => {
  return useMutation({ mutationKey: ["describe"], mutationFn: getDescription });
};
