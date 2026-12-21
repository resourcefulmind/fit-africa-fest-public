/** Staff roles (spec: Decisions > Roles). */
export type Role = "admin" | "rep" | "door";

export const ROLES: readonly Role[] = ["admin", "rep", "door"];

export function isRole(value: unknown): value is Role {
	return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** The signed-in staff member a request carries, or null when signed out. */
export interface StaffMember {
	id: number;
	name: string;
	email: string;
	role: Role;
}

export type Access = "allow" | "unauthenticated" | "forbidden" | "not-found";

/**
 * Which roles may reach each staff area. Admins reach everything; a Rep
 * reaches only Rep screens; Door Staff reach only the Door app, so they never
 * reach a route that shows money.
 */
const AREAS: [prefix: string, roles: readonly Role[]][] = [
	["/admin", ["admin"]],
	["/rep", ["rep", "admin"]],
	["/door", ["door", "admin"]],
	["/api/admin", ["admin"]],
	["/api/rep", ["rep", "admin"]],
	["/api/door", ["door", "admin"]],
];

/**
 * API routes anyone may call. Every other `/api` route outside the staff
 * areas is refused, so a new endpoint is closed until it is listed here or
 * placed under a staff area.
 */
export const PUBLIC_API_ROUTES: readonly string[] = [
	"/api/health",
	"/api/paystack/webhook",
	"/api/register/status",
	"/api/whatsapp/webhook",
];

const within = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The roles allowed on `path`, or null when the path is not a staff area. */
export function rolesFor(path: string): readonly Role[] | null {
	return AREAS.find(([prefix]) => within(path, prefix))?.[1] ?? null;
}

/** Decides whether `staff` (null when signed out) may reach `path`. */
export function authorize(path: string, staff: StaffMember | null): Access {
	const roles = rolesFor(path);
	if (roles === null) {
		if (within(path, "/api") && !PUBLIC_API_ROUTES.includes(path)) return "not-found";
		return "allow";
	}
	if (staff === null) return "unauthenticated";
	return roles.includes(staff.role) ? "allow" : "forbidden";
}

/** Where a staff member lands after signing in. */
export function homeFor(role: Role): string {
	return role === "admin" ? "/admin" : role === "rep" ? "/rep" : "/door";
}
