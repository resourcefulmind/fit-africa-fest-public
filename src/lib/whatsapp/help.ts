import { auditAfter } from "../audit";
import { normalisePhone } from "../phone";
import { CONTACT_EMAIL } from "../site";

/**
 * Who the automatic WhatsApp reply names for help (spec: Decisions >
 * WhatsApp replies), held in `site_settings` and set in Admin settings.
 * Nobody reads the ticket number, so anyone who writes to it is pointed here.
 */
export interface HelpContact {
	name: string | null;
	/** International digits without '+', or null until an Admin sets it. */
	phone: string | null;
}

export async function helpContact(db: D1Database): Promise<HelpContact> {
	const row = await db
		.prepare("SELECT whatsapp_help_name AS name, whatsapp_help_phone AS phone FROM site_settings WHERE id = 1")
		.first<HelpContact>();
	if (!row) throw new Error("site_settings row is missing: apply the D1 migrations");
	return row;
}

export type HelpField = "name" | "phone";

export type SaveHelpResult = { ok: true; changed: boolean } | { ok: false; reason: "invalid"; fields: HelpField[] };

const NAME_MAX = 60;

/**
 * Saves the help contact; both empty clears it, so the reply points to email
 * only. The audit log records that it changed, not the number.
 */
export async function saveHelpContact(
	db: D1Database,
	input: { name: string; phone: string },
	by: number,
	now: number,
): Promise<SaveHelpResult> {
	const name = input.name.trim();
	const phoneText = input.phone.trim();
	const phone = phoneText === "" ? null : normalisePhone(phoneText);
	const fields: HelpField[] = [];
	if (name.length > NAME_MAX || (name === "" && phoneText !== "")) fields.push("name");
	if (phoneText !== "" && phone === null) fields.push("phone");
	if (phoneText === "" && name !== "") fields.push("phone");
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };

	const [saved] = await db.batch([
		db
			.prepare(
				`UPDATE site_settings SET whatsapp_help_name = ?1, whatsapp_help_phone = ?2, updated_at = ?3
				  WHERE id = 1 AND (whatsapp_help_name IS NOT ?1 OR whatsapp_help_phone IS NOT ?2)`,
			)
			.bind(name || null, phone, now),
		auditAfter(db, { by, action: "setting.changed", subject: "setting", subjectId: "whatsapp_help", now }),
	]);
	return { ok: true, changed: saved.meta.changes === 1 };
}

/** The one automatic reply to a message sent to the ticket number. */
export function helpReply(contact: HelpContact): string {
	const lead = "Thanks for your message. This number only sends Fit Africa Fest tickets, so nobody reads replies here.";
	if (contact.phone === null) return `${lead} For help, email ${CONTACT_EMAIL}.`;
	const who = contact.name ?? "us";
	return `${lead} For help, message ${who} on WhatsApp: wa.me/${contact.phone} or email ${CONTACT_EMAIL}.`;
}
