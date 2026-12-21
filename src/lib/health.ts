export interface Health {
	ok: boolean;
	environment: string;
	/** `unmigrated` means D1 answered but the settings row is not there yet. */
	d1: "ok" | "unmigrated" | "error";
	kv: "ok" | "error";
}

interface HealthBindings {
	DB: D1Database;
	MEDIA: KVNamespace;
	ENVIRONMENT: string;
}

/** Confirms this deployment's bindings work: D1 is migrated and KV answers. */
export async function checkHealth(env: HealthBindings): Promise<Health> {
	const [d1, kv] = await Promise.all([checkD1(env.DB), checkKv(env.MEDIA)]);
	return { ok: d1 === "ok" && kv === "ok", environment: env.ENVIRONMENT, d1, kv };
}

async function checkD1(db: D1Database): Promise<Health["d1"]> {
	try {
		const row = await db.prepare("SELECT 1 AS present FROM settings WHERE id = 1").first();
		return row === null ? "unmigrated" : "ok";
	} catch (error) {
		return String(error).includes("no such table") ? "unmigrated" : "error";
	}
}

async function checkKv(media: KVNamespace): Promise<Health["kv"]> {
	try {
		await media.get("health-probe");
		return "ok";
	} catch {
		return "error";
	}
}
