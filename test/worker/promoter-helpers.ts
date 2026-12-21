import { env } from "cloudflare:workers";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { createPromoter, type PromoterInput } from "../../src/lib/promoters/promoters";

let n = 0;

/** An Admin to make Promoters with: a new one each call, so files can clear `staff` freely. */
export async function promoterAdmin(now: number): Promise<number> {
	const email = `promoter-maker-${++n}-${now}@example.test`;
	await addStaff(env.DB, { email, name: `Promoter Maker ${n}`, role: "admin" }, now);
	return (await findActiveStaff(env.DB, email))!.id;
}

/** A Promoter through the Admin's own seam; throws if it was refused. */
export async function makePromoter(now: number, overrides: Partial<PromoterInput> = {}): Promise<{ id: number; code: string }> {
	const result = await createPromoter(
		env.DB,
		{
			name: "Ekorun Run Club",
			code: "EKORUN",
			percent: 10,
			maxRegistrations: 20,
			endsAt: Date.parse("2026-12-04T23:59:00+01:00"),
			contactName: "",
			contactPhone: "",
			notes: "",
			...overrides,
		},
		await promoterAdmin(now),
		now,
	);
	if (!result.ok) throw new Error(`makePromoter: ${JSON.stringify(result)}`);
	return result;
}
