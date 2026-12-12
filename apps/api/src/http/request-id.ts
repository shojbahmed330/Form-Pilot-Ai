import { randomUUID } from "node:crypto";

const VALID_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export function createRequestId(): string {
  return `req_${randomUUID()}`;
}

export function resolveRequestId(value: string | string[] | undefined): string {
  const candidate = Array.isArray(value) ? value[0] : value;

  return candidate !== undefined && VALID_REQUEST_ID.test(candidate)
    ? candidate
    : createRequestId();
}
