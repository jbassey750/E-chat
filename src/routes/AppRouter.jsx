import { Routes, Route, Navigate } from "react-router-dom";
import { useContext } from "react";

import ModeratorLayout from "../components/layout/ModeratorLayout";
import MessagesPage from "../pages/moderator/MessagesPage";
import StatsPage from "../pages/moderator/StatsPage";
import ModeratorHome from "../pages/moderator/ModeratorHome";

import ModeratorLogin from "../pages/moderator/ModeratorLogin";
import NotFound from "../pages/NotFound";
import { ModeratorContext } from "../context/ModeratorContextStore";

function CheckingSession() {
  return (
    <main
      className="min-vh-100 d-flex align-items-center justify-content-center"
      aria-live="polite"
    >
      Checking moderator session...
    </main>
  );
}

function ProtectedWorkspace() {
  const { authStatus, authError, setAuthStatus, verifySession } =
    useContext(ModeratorContext);

  if (authStatus === "checking") {
    return <CheckingSession />;
  }

  if (authStatus === "error") {
    return (
      <main className="min-vh-100 d-flex flex-column align-items-center justify-content-center gap-3">
        <p role="alert">{authError}</p>
        <button
          type="button"
          className="btn btn-outline-secondary"
          onClick={() => {
            setAuthStatus("checking");
            void verifySession();
          }}
        >
          Retry
        </button>
      </main>
    );
  }

  if (authStatus !== "authenticated") {
    return <Navigate to="/moderate/logs/workspace" replace />;
  }

  return <ModeratorLayout />;
}

function AppRouter() {
  const { authStatus } = useContext(ModeratorContext);

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/moderate/logs/workspace" replace />} />
      <Route
        path="/moderate/logs/workspace"
        element={
          authStatus === "checking" ? (
            <CheckingSession />
          ) : authStatus === "authenticated" ? (
            <Navigate to="/moderator/workspace/home" replace />
          ) : (
            <ModeratorLogin />
          )
        }
      />

      <Route
        path="/moderator/workspace"
        element={<ProtectedWorkspace />}
      >
        <Route index element={<Navigate to="home" replace />} /> 
        <Route path="messages" element={<MessagesPage />} />
        <Route path="stats" element={<StatsPage />} />
        <Route path="home" element={<ModeratorHome />} />
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

export default AppRouter;
 