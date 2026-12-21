import { describe, expect, it } from "vitest";
import { authorize, type Role } from "../../src/lib/auth/roles";

const as = (role: Role) => ({ id: 1, name: "Test", email: "t@example.test", role });

describe("authorize", () => {
	it("lets anyone through to public pages", () => {
		expect(authorize("/", null)).toBe("allow");
		expect(authorize("/signin", null)).toBe("allow");
		expect(authorize("/administrator", null)).toBe("allow");
	});

	it("rejects unauthenticated requests to every staff area", () => {
		for (const path of ["/admin", "/admin/staff", "/rep", "/rep/sales", "/door", "/door/scan"]) {
			expect(authorize(path, null)).toBe("unauthenticated");
		}
		for (const path of ["/api/admin/staff", "/api/rep/sales", "/api/door/sync"]) {
			expect(authorize(path, null)).toBe("unauthenticated");
		}
	});

	it("keeps Reps out of Admin routes", () => {
		expect(authorize("/admin", as("rep"))).toBe("forbidden");
		expect(authorize("/admin/staff", as("rep"))).toBe("forbidden");
		expect(authorize("/api/admin/staff", as("rep"))).toBe("forbidden");
		expect(authorize("/rep", as("rep"))).toBe("allow");
	});

	it("keeps Door Staff out of money routes", () => {
		for (const path of ["/admin", "/rep", "/api/admin/handovers", "/api/rep/sales"]) {
			expect(authorize(path, as("door"))).toBe("forbidden");
		}
		expect(authorize("/door", as("door"))).toBe("allow");
	});

	it("lets Admins into every staff area", () => {
		for (const path of ["/admin", "/rep", "/door", "/api/admin/staff"]) {
			expect(authorize(path, as("admin"))).toBe("allow");
		}
	});

	it("denies an unlisted API route by default but leaves public API routes open", () => {
		expect(authorize("/api/health", null)).toBe("allow");
		expect(authorize("/api/paystack/webhook", null)).toBe("allow");
		expect(authorize("/api/register/status", null)).toBe("allow");
		expect(authorize("/api/whatsapp/webhook", null)).toBe("allow");
		expect(authorize("/api/whatsapp", null)).toBe("not-found");
		expect(authorize("/api/paystack", null)).toBe("not-found");
		expect(authorize("/api/register", null)).toBe("not-found");
		expect(authorize("/api/something-new", null)).toBe("not-found");
		expect(authorize("/api/something-new", as("admin"))).toBe("not-found");
	});
});
