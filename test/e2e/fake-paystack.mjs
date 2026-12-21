// A stand-in for Paystack (API and Checkout) for the e2e suite: no Paystack
// keys exist yet, and tests must never reach the real service. The built
// Worker calls it through PAYSTACK_API_BASE (honoured only for loopback
// addresses), and the browser is sent to its Checkout page.
//
// Checkout offers three buttons:
//   "Pay"                 marks the transaction paid, delivers a signed
//                         charge.success webhook, then returns to the callback;
//   "Pay, webhook late"   returns at once and marks it paid with the webhook
//                         4 seconds later, so the confirmation page must poll;
//   "Pay, webhook lost"   marks it paid and returns without a webhook, so only
//                         the confirmation page's server-side verify can find it;
//   "Cancel"              returns to the cancel_action URL.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.FAKE_PAYSTACK_PORT ?? 4411);
const secret = process.env.FAKE_PAYSTACK_SECRET ?? "";
const site = process.env.FAKE_PAYSTACK_SITE ?? "";
if (!secret || !site) throw new Error("FAKE_PAYSTACK_SECRET and FAKE_PAYSTACK_SITE are required");

/** reference -> { amount, email, callback_url, metadata, status } */
const transactions = new Map();

const json = (res, status, body) => {
	res.writeHead(status, { "Content-Type": "application/json" });
	res.end(JSON.stringify(body));
};

const readBody = (req) =>
	new Promise((resolve) => {
		let data = "";
		req.on("data", (chunk) => (data += chunk));
		req.on("end", () => resolve(data));
	});

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

async function deliverWebhook(reference, tx) {
	const body = JSON.stringify({
		event: "charge.success",
		data: { reference, amount: tx.amount, currency: "NGN", status: "success", metadata: tx.metadata },
	});
	const signature = createHmac("sha512", secret).update(body).digest("hex");
	const response = await fetch(`${site}/api/paystack/webhook`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "x-paystack-signature": signature },
		body,
	});
	console.log(`[fake-paystack] webhook ${reference} -> ${response.status}`);
}

createServer(async (req, res) => {
	const url = new URL(req.url, `http://127.0.0.1:${port}`);
	const authorised = req.headers.authorization === `Bearer ${secret}`;

	if (url.pathname === "/health") return json(res, 200, { ok: true });

	if (req.method === "POST" && url.pathname === "/transaction/initialize") {
		if (!authorised) return json(res, 401, { status: false, message: "Invalid key" });
		const body = JSON.parse(await readBody(req));
		if (transactions.has(body.reference)) {
			return json(res, 400, { status: false, message: "Duplicate Transaction Reference", code: "duplicate_reference" });
		}
		if (!Number.isInteger(body.amount) || body.currency !== "NGN" || !body.email) {
			return json(res, 400, { status: false, message: "Invalid request" });
		}
		transactions.set(body.reference, { ...body, status: "abandoned" });
		return json(res, 200, {
			status: true,
			message: "Authorization URL created",
			data: {
				authorization_url: `http://127.0.0.1:${port}/checkout/${encodeURIComponent(body.reference)}`,
				access_code: `ac_${body.reference}`,
				reference: body.reference,
			},
		});
	}

	const verify = /^\/transaction\/verify\/(.+)$/.exec(url.pathname);
	if (req.method === "GET" && verify) {
		if (!authorised) return json(res, 401, { status: false, message: "Invalid key" });
		const reference = decodeURIComponent(verify[1]);
		const tx = transactions.get(reference);
		if (!tx) return json(res, 400, { status: false, message: "Transaction reference not found" });
		return json(res, 200, {
			status: true,
			message: "Verification successful",
			data: {
				id: 4099260516,
				status: tx.status,
				reference,
				amount: tx.amount,
				currency: "NGN",
				channel: "card",
				fees: 100000,
				metadata: tx.metadata,
				customer: { email: tx.email },
			},
		});
	}

	const checkout = /^\/checkout\/([^/]+)(?:\/(pay|pay-late-webhook|pay-no-webhook|cancel))?$/.exec(url.pathname);
	if (checkout) {
		const reference = decodeURIComponent(checkout[1]);
		const tx = transactions.get(reference);
		if (!tx) return json(res, 404, { status: false, message: "No such checkout" });
		const action = checkout[2];
		if (req.method === "GET" && !action) {
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
			const path = `/checkout/${encodeURIComponent(reference)}`;
			return res.end(`<!doctype html><title>Fake Paystack Checkout</title><h1>Fake Paystack Checkout</h1>
<p>Pay <span data-amount>${tx.amount}</span> kobo as ${escape(tx.email)}</p>
<form method="post" action="${path}/pay"><button>Pay</button></form>
<form method="post" action="${path}/pay-late-webhook"><button>Pay, webhook late</button></form>
<form method="post" action="${path}/pay-no-webhook"><button>Pay, webhook lost</button></form>
<form method="post" action="${path}/cancel"><button>Cancel</button></form>`);
		}
		if (req.method === "POST" && action === "cancel") {
			res.writeHead(303, { Location: tx.metadata.cancel_action });
			return res.end();
		}
		if (req.method === "POST" && action === "pay-late-webhook") {
			setTimeout(() => {
				tx.status = "success";
				deliverWebhook(reference, tx).catch((error) => console.error("[fake-paystack] webhook failed", error));
			}, 4000);
		} else if (req.method === "POST") {
			tx.status = "success";
			if (action === "pay") await deliverWebhook(reference, tx);
		}
		if (req.method === "POST") {
			const back = new URL(tx.callback_url);
			back.searchParams.set("trxref", reference);
			back.searchParams.set("reference", reference);
			res.writeHead(303, { Location: back.toString() });
			return res.end();
		}
	}

	json(res, 404, { status: false, message: "Not found" });
}).listen(port, "127.0.0.1", () => console.log(`[fake-paystack] listening on ${port}`));
