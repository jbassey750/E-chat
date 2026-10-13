import { useCallback, useEffect, useState } from "react";
import api, { AUTH_FAILURE_EVENT } from "../api/axios";
import { ModeratorContext } from "./ModeratorContextStore";

export const ModeratorProvider = ({ children }) => {
  const [isConnected, setIsConnected] = useState(false);
  const [toast, setToast] = useState(null);
  const [authStatus, setAuthStatus] = useState(() =>
    localStorage.getItem("token") ? "checking" : "unauthenticated",
  );
  const [authError, setAuthError] = useState("");
  const [moderator, setModerator] = useState(null);

  const clearSession = useCallback(() => {
    localStorage.removeItem("token");
    setModerator(null);
    setIsConnected(false);
    setToast(null);
    setAuthError("");
    setAuthStatus("unauthenticated");
  }, []);

  const setSession = useCallback((token, user) => {
    localStorage.setItem("token", token);
    setModerator(user);
    setAuthError("");
    setAuthStatus("authenticated");
  }, []);

  const verifySession = useCallback(async () => {
    try {
      const token = localStorage.getItem("token");

      if (!token) {
        clearSession();
        return;
      }

      const response = await api.get("/profile/me", { timeout: 15000 });
      const user = response.data?.user;
      const isActiveModerator =
        user?.role === "moderator" &&
        (!user.moderatorAccountStatus ||
          user.moderatorAccountStatus === "active");

      if (!response.data?.success || !isActiveModerator) {
        clearSession();
        return;
      }

      setModerator(user);
      setAuthError("");
      setAuthStatus("authenticated");
    } catch (error) {
      if ([401, 403, 404].includes(error.response?.status)) {
        clearSession();
        return;
      }

      setAuthError(
        "Unable to verify your moderator session. Check your connection and try again.",
      );
      setAuthStatus("error");
    }
  }, [clearSession]);

  useEffect(() => {
    void Promise.resolve().then(verifySession);
  }, [verifySession]);

  useEffect(() => {
    window.addEventListener(AUTH_FAILURE_EVENT, clearSession);

    return () => {
      window.removeEventListener(AUTH_FAILURE_EVENT, clearSession);
    };
  }, [clearSession]);

  return (
    <ModeratorContext.Provider
      value={{
        isConnected,
        setIsConnected,
        toast,
        setToast,
        authStatus,
        authError,
        moderator,
        setSession,
        clearSession,
        verifySession,
      }}
    >
      {children}
    </ModeratorContext.Provider>
  );
};