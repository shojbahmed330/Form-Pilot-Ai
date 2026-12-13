import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { AuthContext, type AuthContextValue, type AuthResult } from "./context";

type AuthProviderProps = {
  children: ReactNode;
};

export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const configured = supabase !== null;

  useEffect(() => {
    if (supabase === null) {
      setLoading(false);
      return;
    }

    let active = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) {
          setSession(data.session);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
        }
      });

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession);
        setLoading(false);
      }
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const unavailable: AuthResult = {
      error: "Supabase is not configured for this environment.",
    };

    return {
      configured,
      loading,
      session,
      user: session?.user ?? null,
      async signIn(email, password) {
        if (supabase === null) return unavailable;

        const { error } = await supabase.auth.signInWithPassword({ email, password });

        return error ? { error: friendlyAuthError(error.message) } : {};
      },
      async signUp({ email, password, fullName }) {
        if (supabase === null) return unavailable;

        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              account_type: "customer",
              full_name: fullName,
            },
          },
        });

        if (error) return { error: friendlyAuthError(error.message) };

        if (data.session === null) {
          return {
            message: "Check your inbox to confirm your email address, then sign in.",
            needsConfirmation: true,
          };
        }

        return {};
      },
      async signOut() {
        if (supabase === null) return;
        await supabase.auth.signOut();
      },
      async resetPassword(email) {
        if (supabase === null) return unavailable;

        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/portal/login`,
        });

        return error
          ? { error: friendlyAuthError(error.message) }
          : { message: "If that email exists, a password reset link has been sent." };
      },
      async updateEmail(email) {
        if (supabase === null) return unavailable;

        const { error } = await supabase.auth.updateUser(
          { email },
          { emailRedirectTo: `${window.location.origin}/portal/login` },
        );

        return error
          ? { error: friendlyAuthError(error.message) }
          : { message: "Check your inbox to confirm the new email address." };
      },
      async updatePassword(password) {
        if (supabase === null) return unavailable;

        const { error } = await supabase.auth.updateUser({ password });

        return error
          ? { error: friendlyAuthError(error.message) }
          : { message: "Your password has been updated." };
      },
      async refreshSession() {
        if (supabase === null) return;
        const { data } = await supabase.auth.getSession();
        setSession(data.session);
      },
    };
  }, [configured, loading, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function friendlyAuthError(message: string): string {
  const normalized = message.toLowerCase();

  if (normalized.includes("invalid login credentials")) {
    return "Email or password is incorrect.";
  }

  if (normalized.includes("email not confirmed")) {
    return "Please confirm your email address before signing in.";
  }

  if (normalized.includes("already registered") || normalized.includes("already exists")) {
    return "An account with this email already exists.";
  }

  if (normalized.includes("password")) {
    return "Password must meet the account security requirements.";
  }

  if (normalized.includes("rate limit") || normalized.includes("too many")) {
    return "Too many attempts. Please wait and try again.";
  }

  if (normalized.includes("email")) {
    return "That email address could not be used. Check it and try again.";
  }

  return "Authentication failed. Please try again.";
}
