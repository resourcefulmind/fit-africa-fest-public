import { helpContact, helpReply } from "./help";
import { sendText, signatureValid, type WhatsappConfig } from "./cloud-api";

/**
 * Meta's WhatsApp webhook (`/api/whatsapp/webhook`, #16). GET is the
 * subscription handshake; POST carries delivery receipts for the Ticket
 * messages and messages people send to the ticket number, each of which gets
 * one automatic reply per number (spec: Decisions > WhatsApp replies).
 *
 * Meta retries anything but 200 for up to 7 days and may deliver an event
 * twice, so every write here is safe to repeat.
 */

const text = (body: string, status: number) =>
	new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** The handshake: echo `hub.challenge` when the verify token matches ours. */
export function verifySubscription(url: URL, verifyToken: string | undefined): Response {
	const token = verifyToken?.trim();
	if (!token) return text("WhatsApp is not configured", 503);
	const mode = url.searchParams.get("hub.mode");
	const challenge = url.searchParams.get("hub.challenge");
	if (mode !== "subscribe" || url.searchParams.get("hub.verify_token") !== token || challenge === null) return text("Forbidden", 403);
	return text(challenge, 200);
}

export interface WebhookDeps {
	db: D1Database;
	/** `WHATSAPP_APP_SECRET`; without it every event is refused. */
	appSecret: string | undefined;
	/** Null while the token or phone number id is unset: receipts are still recorded, but nobody is replied to. */
	whatsapp: WhatsappConfig | null;
	now: number;
}

interface Status {
	id?: string;
	status?: string;
	timestamp?: string;
	errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}

interface Message {
	from?: string;
}

interface Payload {
	entry?: { changes?: { field?: string; value?: { statuses?: Status[]; messages?: Message[] } }[] }[];
}

/** How far along a receipt is; a receipt never moves back. `failed` always lands. */
const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

export async function handleWhatsappEvents(request: Request, deps: WebhookDeps): Promise<Response> {
	const secret = deps.appSecret?.trim();
	if (!secret) return text("WhatsApp is not configured", 503);
	const raw = await request.text();
	if (!(await signatureValid(secret, raw, request.headers.get("x-hub-signature-256")))) return text("Bad signature", 401);

	let payload: Payload;
	try {
		payload = JSON.parse(raw);
	} catch {
		return text("Bad request", 400);
	}

	const values = (payload.entry ?? []).flatMap((entry) => entry.changes ?? []).filter((change) => change.field === "messages");
	const statuses = values.flatMap((change) => change.value?.statuses ?? []);
	const senders = new Set(
		values
			.flatMap((change) => change.value?.messages ?? [])
			.map((message) => message.from)
			.filter((from): from is string => typeof from === "string" && /^[1-9]\d{7,14}$/.test(from)),
	);

	const receipts = statuses.filter((s) => typeof s.id === "string" && s.status !== undefined && s.status in RANK);
	if (receipts.length > 0) await deps.db.batch(receipts.map((s) => receiptStatement(deps.db, s, deps.now)));
	for (const phone of senders) await replyOnce(deps, phone);
	return text("OK", 200);
}

function receiptStatement(db: D1Database, status: Status, now: number): D1PreparedStatement {
	const at = Number(status.timestamp) * 1000;
	const error = status.errors?.[0];
	const detail = error ? `${error.code ?? ""} ${error.error_data?.details ?? error.message ?? error.title ?? ""}`.trim().slice(0, 200) : null;
	return db
		.prepare(
			`UPDATE outbox SET receipt = ?2, receipt_at = ?3, last_error = COALESCE(?4, last_error)
			  WHERE channel = 'whatsapp' AND provider_id = ?1
			    AND (receipt IS NULL OR ?5 > (CASE receipt WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 4 END))`,
		)
		.bind(status.id, status.status, Number.isFinite(at) && at > 0 ? at : now, detail, RANK[status.status!]);
}

/**
 * The one automatic reply to a number. The number is recorded first, so two
 * deliveries of the same message reply once; if the reply cannot be sent, the
 * record is taken back, so their next message tries again.
 */
async function replyOnce(deps: WebhookDeps, phone: string): Promise<void> {
	if (deps.whatsapp === null) return;
	const first = await deps.db
		.prepare(`INSERT INTO whatsapp_replies (phone, replied_at) VALUES (?1, ?2) ON CONFLICT (phone) DO NOTHING RETURNING phone`)
		.bind(phone, deps.now)
		.first();
	if (first === null) return;
	const result = await sendText(deps.whatsapp, phone, helpReply(await helpContact(deps.db)));
	if (!result.ok) {
		console.error("whatsapp reply not sent", result.error);
		await deps.db.prepare(`DELETE FROM whatsapp_replies WHERE phone = ?1 AND replied_at = ?2`).bind(phone, deps.now).run();
	}
}
