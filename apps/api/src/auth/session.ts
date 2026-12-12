import type { Principal } from "./principal.js";

export type SessionResolverRequest = {
  headers: {
    authorization?: string | undefined;
  };
};

export type SessionResolver = (request: SessionResolverRequest) => Promise<Principal | null>;

export const noSessionResolver: SessionResolver = async () => null;
