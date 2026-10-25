import { z } from "zod";

export const SettingsSchema = z.object({
  keybindings: z.object({
    extension: z.string(),
    popup: z.string(),
  }),
});

export type SettingsType = z.infer<typeof SettingsSchema>;
