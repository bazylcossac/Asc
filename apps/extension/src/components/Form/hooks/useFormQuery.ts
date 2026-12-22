import { useMutation } from "@tanstack/react-query";
import { api } from "../../../lib/messaging";

type DescribeParams = {
  query: string;
  dataUrl: string | undefined;
};

const getDescription = async ({ query, dataUrl }: DescribeParams) => {
  if (!dataUrl) {
    throw new Error("No data URL provided");
  }

  const data = await api.describe({ imageUrls: [dataUrl], query });
  return data;
};

export const useDescribeMutation = () => {
  return useMutation({ mutationKey: ["describe"], mutationFn: getDescription });
};
