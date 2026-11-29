import type { ReactNode } from "react";
import { Navigate, useNavigate } from "react-router";
import { useAuth } from "../context/useAuth";
import { AmbientLight } from "./ambient/AmbientLight";
import { AppHeader } from "./AppHeader";
import { InterviewerNav } from "./InterviewerNav";
import "../stylesheets/studentDashboard.css";

/** Page frame for interviewer-only pages: same header and layout as the interviewer dashboard. */
export function InterviewerShell({ crumb, children }: { crumb: string; children: ReactNode }) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  if (user && user.role !== "interviewer") {
    return <Navigate to="/dashboard" replace />;
  }

  async function handleLogout() {
    navigate("/", { replace: true });
    try {
      await logout();
    } catch (error) {
      console.error("Logout failed:", error);
    }
  }

  return (
    <div className="dashboard page">
      <AmbientLight scene="app" />
      <AppHeader crumb={crumb}>
        {user && (
          <span className="app-header__greeting muted">
            Signed in as {user.name.split(" ")[0]}
          </span>
        )}
        <button type="button" className="btn btn--sm btn--ghost" onClick={handleLogout}>
          Log out
        </button>
      </AppHeader>

      <main id="main" className="dashboard-main wrap wrap--wide">
        <InterviewerNav />
        {children}
      </main>
    </div>
  );
}
