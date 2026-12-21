import { expect, test } from "@playwright/test";

// The e2e server has no Meta secrets, so the webhook says it is not set up
// rather than accepting anything (the signed paths are covered in test/worker/whatsapp.test.ts).
test("the WhatsApp webhook answers, and refuses everything until Meta's secrets are set", async ({ request }) => {
	const handshake = await request.get("/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=42");
	expect(handshake.status()).toBe(503);
	expect(handshake.headers()["cache-control"]).toBe("no-store");

	const event = await request.post("/api/whatsapp/webhook", { data: { object: "whatsapp_business_account" } });
	expect(event.status()).toBe(503);
});
