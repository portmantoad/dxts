import type { z } from 'zod';

export interface CompleteRequest<T> {
  system: string;
  user: string;
  images?: string[];               // base64 PNGs, shown before the text in this order
  schema: z.ZodType<T>;
  run?: string;
}

export type Complete = <T>(req: CompleteRequest<T>) => Promise<{ value: T; model: string }>;
