import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { AuthContext, type AuthContextValue, type AuthResult, type AuthStatus } from "./context";
import { resetPasswordViaEmailApi, signUpViaEmailApi } from "./email-auth-api";
import { resolveUiRole } from "./role";

type AuthProviderProps = {
  children: ReactNode;
};

const SESSION_ERROR = "We could not verify your session. Check your connection and try again.";

export function AuthProvider({ children }: AuthProviderProps) {
  const configured = supabase !== null;
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(configured);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (supabase === null) {
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    let eventSeen = false;
    let subscription: { unsubscribe: () => void } | null = null;

    setLoading(true);
    setError(null);

    const applySession = (nextSession: Session | null) => {
      if (!active) return;

      setSession(nextSession);
      setLoading(false);
      setError(null);
    };

    try {
      const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
        if (!active) return;

        eventSeen = true;

        if (event === "SIGNED_OUT") {
          applySession(null);
          return;
        }

        applySession(nextSession);
      });

      subscription = data.subscription;
    } catch {
      setError(SESSION_ERROR);
      setLoading(false);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      if (!active || eventSeen) return;

      setError(SESSION_ERROR);
      setLoading(false);
    }, 10000);

    supabase.auth
      .getSession()
      .then(({ data: sessionData, error: sessionError }) => {
        if (!active || eventSeen) return;

        if (sessionError) {
          setError(friendlySessionError(sessionError.message));
          setLoading(false);
          return;
        }

        applySession(sessionData.session);
      })
      .catch(() => {
        if (!active || eventSeen) return;

        setError(SESSION_ERROR);
        setLoading(false);
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
      });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      subscription?.unsubscribe();
    };
  }, [attempt]);

  const retryInitialization = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAttempt((current) => current + 1);
  }, []);

  const status: AuthStatus = loading
    ? "initializing"
    : error !== null
      ? "error"
      : session !== null
        ? "authenticated"
        : "unauthenticated";

  const value = useMemo<AuthContextValue>(() => {
    const unavailable: AuthResult = {
      error: "Supabase is not configured for this environment.",
    };

    return {
      configured,
      loading,
      status,
      error,
      session,
      user: session?.user ?? null,
      role: resolveUiRole(session?.user ?? null),
      async signIn(email, password) {
        if (supabase === null) return unavailable;

        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (signInError) {
          return { error: friendlyAuthError(signInError.message) };
        }

        if (data.session !== null) {
          setSession(data.session);
        }

        return {};
      },
      async signUp({ email, password, fullName }) {
        if (supabase === null) return unavailable;

        const emailApiResult = await signUpViaEmailApi({ email, password, fullName });
        if (emailApiResult !== null) {
          return emailApiResult;
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              account_type: "customer",
              full_name: fullName,
            },
          },
        });

        if (signUpError) return { error: friendlyAuthError(signUpError.message) };

        if (data.session === null) {
          return {
            message: "Check your inbox to confirm your email address, then sign in.",
            needsConfirmation: true,
          };
        }

        setSession(data.session);
        return {};
      },
      async signOut() {
        if (supabase === null) return unavailable;

        const { error: signOutError } = await supabase.auth.signOut();

        if (signOutError) {
          return { error: friendlyAuthError(signOutError.message) };
        }

        setSession(null);
        return {};
      },
      async resetPassword(email) {
        if (supabase === null) return unavailable;

        const emailApiResult = await resetPasswordViaEmailApi(email);
        if (emailApiResult !== null) {
          return emailApiResult;
        }

        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/portal/reset-password`,
        });

        return resetError
          ? { error: friendlyAuthError(resetError.message) }
          : {
              message:
                "If an account exists for this email, a password reset link has been sent. Please check your inbox.",
            };
      },
      async updateEmail(email) {
        if (supabase === null) return unavailable;

        const { error: updateError } = await supabase.auth.updateUser(
          { email },
          { emailRedirectTo: `${window.location.origin}/portal/login` },
        );

        return updateError
          ? { error: friendlyAuthError(updateError.message) }
          : { message: "Check your inbox to confirm the new email address." };
      },
      async updatePassword(password) {
        if (supabase === null) return unavailable;

        const { error: updateError } = await supabase.auth.updateUser({ password });

        return updateError
          ? { error: friendlyAuthError(updateError.message) }
          : { message: "Your password has been updated." };
      },
      async refreshSession() {
        if (supabase === null) return unavailable;

        const { data, error: refreshError } = await supabase.auth.refreshSession();

        if (refreshError) {
          setSession(null);
          return { error: friendlySessionError(refreshError.message) };
        }

        setSession(data.session);
        return {};
      },
      retryInitialization,
    };
  }, [configured, error, loading, retryInitialization, session, status]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function friendlySessionError(message: string): string {
  const normalized = message.toLowerCase();

  if (normalized.includes("network") || normalized.includes("fetch")) {
    return "We could not reach the authentication service. Check your connection and try again.";
  }

  return SESSION_ERROR;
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
