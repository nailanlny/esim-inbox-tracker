import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Role } from "../types";

// Route-level guard on top of the backend's own role checks (defense in depth) - keeps a
// user who isn't in `roles` from even landing on the page via a direct URL.
export function RequireRole({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) {
    return <Navigate to="/overview" replace />;
  }
  return <Outlet />;
}
