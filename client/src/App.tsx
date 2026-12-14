import { ComponentType, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { RequireRole } from "./components/RequireRole";
import { FULL_MENU_ROLES } from "./lib/menuAccess";
import { LoginPage } from "./pages/LoginPage";

// Each page loads when it's first opened, so signing in doesn't download every page at once.
// Login stays in the main bundle - it's the first screen.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const OverviewPage = page(() => import("./pages/OverviewPage"), "OverviewPage");
const InventoryPage = page(() => import("./pages/InventoryPage"), "InventoryPage");
const CollectorPage = page(() => import("./pages/CollectorPage"), "CollectorPage");
const DevicesPage = page(() => import("./pages/DevicesPage"), "DevicesPage");
const LogsPage = page(() => import("./pages/LogsPage"), "LogsPage");
const UsersPage = page(() => import("./pages/UsersPage"), "UsersPage");
const PhysicalSimInventoryPage = page(() => import("./pages/PhysicalSimInventoryPage"), "PhysicalSimInventoryPage");

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/overview" replace />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/sim-inventory" element={<PhysicalSimInventoryPage />} />
          <Route path="/devices" element={<DevicesPage />} />

          {/* Not part of Operations Admin's menu (lib/menuAccess). */}
          <Route element={<RequireRole roles={FULL_MENU_ROLES} />}>
            <Route path="/collector" element={<CollectorPage />} />
            <Route path="/logs" element={<LogsPage />} />
          </Route>

          <Route element={<RequireRole roles={["SUPER_ADMIN"]} />}>
            <Route path="/users" element={<UsersPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/overview" replace />} />
    </Routes>
  );
}
