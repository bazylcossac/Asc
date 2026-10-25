import z from "zod";

const fileSizeLimit = 10 * 1024 * 1024; // 10MB

export const REPORT_TYPES = {
  BUG: "BUG",
  REQUEST_FEATURE: "REQUEST_FEATURE",
  GET_SUPPORT: "GET_SUPPORT",
  OTHER: "OTHER",
} as const;

export type ReportType = (typeof REPORT_TYPES)[keyof typeof REPORT_TYPES];

const ReportType = z.enum([
  REPORT_TYPES.BUG,
  REPORT_TYPES.REQUEST_FEATURE,
  REPORT_TYPES.GET_SUPPORT,
  REPORT_TYPES.OTHER,
]);

export const FileSchema = z
  .instanceof(File)
  .refine(
    (file) =>
      [
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/svg+xml",
        "image/gif",
        "image/webp",
        "video/mp4",
        "video/webm",
        "video/ogg",
      ].includes(file.type),
    { message: "Invalid file type" }
  )
  .refine((file) => file.size <= fileSizeLimit, {
    message: "File size should not exceed 10MB",
  });

export const ContactSchema = z.object({
  reportType: ReportType,
  subject: z.string().min(5).max(100),
  message: z.string().min(10).max(1000),
  file: FileSchema.optional(),
});

export type ContactFormTypes = z.infer<typeof ContactSchema>;
