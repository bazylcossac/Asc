import type { Area } from "./types";

function load(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read the image."));
    image.src = source;
  });
}

/** Cuts a region out of a screenshot of the visible page. */
export async function crop(screenshot: string, area: Area): Promise<string> {
  const image = await load(screenshot);
  const scale = image.naturalWidth / window.innerWidth;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(area.width * scale);
  canvas.height = Math.round(area.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not cut out the region.");
  context.drawImage(
    image,
    area.x * scale,
    area.y * scale,
    canvas.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas.toDataURL("image/png");
}

const MAX_FILE_SIZE = 5 * 1024 * 1024;
export const FILE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export async function readFile(file: File): Promise<string> {
  if (!FILE_TYPES.includes(file.type))
    throw new Error("Attach a PNG, JPEG or WebP image.");
  if (file.size > MAX_FILE_SIZE)
    throw new Error("This image is too large. The limit is 5 MB.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.readAsDataURL(file);
  });
}
