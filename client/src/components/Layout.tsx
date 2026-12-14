import { statusLabel } from "../lib/statusLabel";
import { useEffect, useState, Suspense } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { canOpenPath } from "../lib/menuAccess";
import { NotificationBell } from "./NotificationBell";
import { ThemeDropdown } from "./ThemeDropdown";

const SIDEBAR_COLLAPSED_KEY = "esim-tracker-sidebar-collapsed";

// Module-based navigation: new modules are added here as new entries.
const NAV_ITEMS = [
  { to: "/overview", label: "Overview", icon: HomeIcon },
  { to: "/inventory", label: "eSIM Inventory", icon: SimIcon },
  { to: "/sim-inventory", label: "SIM Inventory", icon: PhysicalSimIcon },
  { to: "/devices", label: "Device", icon: DeviceIcon },
  { to: "/collector", label: "Collector", icon: CollectorIcon },
  { to: "/logs", label: "Logs", icon: LogIcon },
];

// User management is restricted to Super Admin, so it's only listed for that role.
const SUPER_ADMIN_NAV_ITEM = { to: "/users", label: "Users", icon: UsersIcon };

export function Layout() {
  const { user, logout } = useAuth();
  const navItems = (user?.role === "SUPER_ADMIN" ? [...NAV_ITEMS, SUPER_ADMIN_NAV_ITEM] : NAV_ITEMS).filter((item) =>
    canOpenPath(user?.role, item.to)
  );

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      // ignore storage errors (e.g. private browsing)
    }
  }, [collapsed]);

  return (
    <div className="drawer lg:drawer-open">
      <input id="app-drawer" type="checkbox" className="drawer-toggle" />

      <div className="drawer-content flex min-h-screen flex-col">
        <header className="navbar sticky top-0 z-20 border-b border-base-300 bg-base-100/95 backdrop-blur">
          <div className="flex-1 gap-2">
            <label htmlFor="app-drawer" className="btn btn-square btn-ghost lg:hidden" aria-label="Open menu">
              <MenuIcon />
            </label>
            <span className="text-sm font-medium text-base-content/60">eSIM Inbox Tracker</span>
          </div>
          <div className="flex-none gap-2">
            <NotificationBell />
            <ThemeDropdown />

            <div className="dropdown dropdown-end">
              <button tabIndex={0} className="btn btn-ghost flex items-center gap-2 normal-case">
                <div className="avatar placeholder">
                  <div className="w-8 rounded-full bg-primary text-primary-content">
                    <span className="text-xs">{initials(user?.name)}</span>
                  </div>
                </div>
                <div className="hidden text-left sm:block">
                  <p className="text-sm font-semibold leading-tight">{user?.name}</p>
                  <p className="text-xs text-base-content/60 leading-tight">{statusLabel(user?.role)}</p>
                </div>
              </button>
              <ul tabIndex={0} className="menu dropdown-content z-30 mt-2 w-48 rounded-box bg-base-100 p-2 shadow-lg border border-base-300">
                <li>
                  <button onClick={logout} className="text-error">
                    <LogoutIcon /> Logout
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6">
          <Suspense
            fallback={
              <p className="caption flex items-center gap-2 p-2">
                <span className="loading loading-spinner loading-xs" /> Loading...
              </p>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      <div className="drawer-side z-30">
        <label htmlFor="app-drawer" aria-label="Close menu" className="drawer-overlay"></label>
        <aside
          className={`min-h-full border-r border-base-300 bg-base-100 transition-[width] duration-200 ${
            collapsed ? "w-16" : "w-64"
          }`}
        >
          <div className={`flex items-center border-b border-base-300 px-3 py-4 ${collapsed ? "justify-center" : "justify-between gap-2"}`}>
            {!collapsed && (
              <div>
                <p className="text-xl font-bold tracking-tight text-primary">eSIM Inbox Tracker</p>
                <p className="caption">eSIM &amp; SIM inventory</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="btn btn-square btn-ghost btn-sm hidden lg:flex"
              aria-label={collapsed ? "Expand menu" : "Collapse menu"}
              title={collapsed ? "Expand menu" : "Collapse menu"}
            >
              <CollapseIcon collapsed={collapsed} />
            </button>
          </div>

          <ul className="menu p-3 text-sm">
            {navItems.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  className={({ isActive }) => (isActive ? "active font-semibold" : "")}
                  title={collapsed ? item.label : undefined}
                >
                  <item.icon />
                  {!collapsed && item.label}
                </NavLink>
              </li>
            ))}
          </ul>

        </aside>
      </div>
    </div>
  );
}

function initials(name?: string) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function CollapseIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      {collapsed ? (
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      ) : (
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 5l-7 7 7 7" />
      )}
    </svg>
  );
}

function MenuIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 5v1a3 3 0 01-3 3H6a3 3 0 01-3-3V6a3 3 0 013-3h4a3 3 0 013 3v1" />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  );
}

function SimIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V9l-6-6z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M13 3v6h6" />
    </svg>
  );
}

function PhysicalSimIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <rect x="4" y="5" width="16" height="14" rx="2" strokeLinecap="round" strokeLinejoin="round" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 5v-.5A1.5 1.5 0 019.5 3h5A1.5 1.5 0 0116 4.5V5" />
      <rect x="8" y="9" width="4" height="4" rx="0.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DeviceIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <rect x="7" y="2" width="10" height="20" rx="2" strokeLinecap="round" strokeLinejoin="round" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M11 18h2" />
    </svg>
  );
}

function CollectorIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l9-5 9 5-9 5-9-5z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 8v8l9 5 9-5V8M12 13v8" />
    </svg>
  );
}

function LogIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 17h6M9 13h6m-6-4h6M5 21h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m5-5.13a4 4 0 100-8 4 4 0 000 8zm6 3a4 4 0 00-8 0" />
    </svg>
  );
}
