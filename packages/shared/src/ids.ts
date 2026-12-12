import { z } from "zod";

export const uuidSchema = z.string().uuid();

export type Uuid = string & { readonly __brand: "Uuid" };

export function asUuid(value: string): Uuid {
  return uuidSchema.parse(value) as Uuid;
}

export function isUuid(value: unknown): value is Uuid {
  return typeof value === "string" && uuidSchema.safeParse(value).success;
}
