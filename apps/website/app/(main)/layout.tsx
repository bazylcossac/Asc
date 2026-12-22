import type { PropsWithChildren } from "react";

export default function MainLayout({ children }: PropsWithChildren) {
  return <div className="bg-card">{children}</div>;
}
