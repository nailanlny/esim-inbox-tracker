import { Role } from "../types";

// Operations Admin only works the inventory: these are the only menus it sees and can open.
// Every other role keeps the full menu (Users stays Super Admin only - see Layout).
const OPERATIONS_ADMIN_PATHS = ["/overview", "/inventory", "/sim-inventory", "/devices"];

// Roles that can open the menus Operations Admin can't, for the route guard in App.
export const FULL_MENU_ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "USER"];

export function canOpenPath(role: Role | undefined, path: string): boolean {
  return role !== "OPERATIONS_ADMIN" || OPERATIONS_ADMIN_PATHS.includes(path.split("?")[0]);
}
