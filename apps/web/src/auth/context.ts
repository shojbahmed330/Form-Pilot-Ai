import { createContext, useContext } from "react";
import type { Session, User } from "@supabase/supabase-js";
import type { UiRole } from "./role";

export type AuthResult = {
  error?: string;
  message?: string;
  needsConfirmation?: boolean;
};

export type AuthStatus = "initializing" | "authenticated" | "unauthenticated" | "error";

export type AuthContextValue = {
  configured: boolean;
  loading: boolean;
  status: AuthStatus;
  error: string | null;
  session: Session | null;
  user: User | null;
  /** UI routing hint only. Never an authorization boundary. */
  role?: UiRole | null;
  signIn(email: string, password: string): Promise<AuthResult>;
  signUp(input: { email: string; password: string; fullName: string }): Promise<AuthResult>;
  signOut(): Promise<AuthResult>;
  resetPassword(email: string): Promise<AuthResult>;
  updateEmail(email: string): Promise<AuthResult>;
  updatePassword(password: string): Promise<AuthResult>;
  refreshSession(): Promise<AuthResult>;
  retryInitialization(): Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }

  return context;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
