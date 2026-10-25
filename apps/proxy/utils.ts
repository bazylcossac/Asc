import { promises } from "fs";
import type { ChatRequest } from "@openrouter/sdk/models";

export async function encodeImageToBase64(imagePath: string): Promise<string> {
  const imageBuffer = await promises.readFile(imagePath);
  const base64Image = imageBuffer.toString("base64");
  return `data:image/jpeg;base64,${base64Image}`;
}

export const getPayload = async (
  model: string,
  text: string,
  imageUrls: string[],
  websiteUrl?: string,
): Promise<ChatRequest & { stream: false }> => ({
  model: `${model}${process.env.OPEN_ROUTER_PRESET || "@preset/askme"}`,
  messages: [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: websiteUrl ? `${text}\n\nWebsite reference: ${websiteUrl}` : text,
        },
        ...imageUrls.map((url) => ({
          type: "image_url" as const,
          imageUrl: { url },
        })),
      ],
    },
  ],
  stream: false,
});
