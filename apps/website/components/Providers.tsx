"use client";

import ConnectProvider from "@/features/Connect/providers/ConnectProvider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PropsWithChildren } from "react";

const queryClient = new QueryClient();

export default function Providers({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>
      <ConnectProvider>{children}</ConnectProvider>
    </QueryClientProvider>
  );
}
