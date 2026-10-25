"use server";

import { auth } from "@/utils/auth-server";
import { headers } from "next/headers";

export const generateSetupToken = async () => {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    const userId = session?.user?.id;

    if (!userId) return { status: false, token: null };

    const result = await fetch(
      `${process.env.BASE_PROXY_URL || process.env.NEXT_PUBLIC_BASE_PROXY_URL || "http://localhost:3002"}/user/generateSetupToken`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      }
    );

    if (!result.ok) {
      return { token: null, status: false };
    }

    const data = await result.json();
    const setupToken = data.setupToken;

    return { token: setupToken, status: true };
  } catch (error) {
    console.log(error);
    return { token: null, status: false };
  }
};
