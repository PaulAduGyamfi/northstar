import { z } from "zod";

// Display data only. Omit for unscored jobs or older responses.
export const JobFit = z
  .object({
    score: z.number().int().min(0).max(100),
    band: z.string(),
  })
  .optional();
