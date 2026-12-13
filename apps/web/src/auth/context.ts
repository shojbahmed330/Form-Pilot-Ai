import { createContext, useContext } from "react";
import type { Session, User } from "@supabase/supabase-js";

export type AuthResult = {
  error?: string;
  message?: string;
  needsConfirmation?: boolean;
};

export type AuthContextValue = {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  signIn(email: string, password: string): Promise<AuthResult>;
  signUp(input: { email: string; password: string; fullName: string }): Promise<AuthResult>;
  signOut(): Promise<void>;
  resetPassword(email: string): Promise<AuthResult>;
  updateEmail(email: string): Promise<AuthResult>;
  updatePassword(password: string): Promise<AuthResult>;
  refreshSession(): Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }

  return context;
}
