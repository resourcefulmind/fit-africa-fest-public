/// <reference types="@astrojs/cloudflare/types" />

declare namespace Cloudflare {
	// Secrets are not in wrangler.jsonc, so `wrangler types` (run with
	// `--env-file /dev/null` so a local .dev.vars cannot change its output)
	// does not know them. Both are optional: without RESEND_API_KEY email is
	// logged instead of sent; without BOOTSTRAP_ADMIN_EMAILS nobody new is
	// made an Admin.
	interface Env {
		RESEND_API_KEY?: string;
		/** Comma-separated addresses that become Admins at their first sign-in request. */
		BOOTSTRAP_ADMIN_EMAILS?: string;
		/** Turnstile widget secret. Without it the Partners form refuses every enquiry. */
		TURNSTILE_SECRET_KEY?: string;
		/** Paystack secret key (`sk_test_…` on staging, `sk_live_…` on production). Without it online checkout is off. */
		PAYSTACK_SECRET_KEY?: string;
		/** e2e only: a local fake Paystack. Ignored unless it is a loopback `http://` address. */
		PAYSTACK_API_BASE?: string;
		/** Meta's permanent System User access token. With WHATSAPP_PHONE_NUMBER_ID, it turns WhatsApp sending on (docs/whatsapp.md). */
		WHATSAPP_TOKEN?: string;
		/** The ticket number's id in the Meta app (WhatsApp > API Setup), not the number itself. */
		WHATSAPP_PHONE_NUMBER_ID?: string;
		/** The Meta app's secret, which signs every webhook. Without it the webhook refuses all events. */
		WHATSAPP_APP_SECRET?: string;
		/** A string of our own, entered in the Meta app when subscribing the webhook. */
		WHATSAPP_VERIFY_TOKEN?: string;
	}
}

declare namespace App {
	interface Locals {
		/** The signed-in staff member, set by the middleware on staff routes only. */
		staff?: import("./lib/auth/roles").StaffMember;
	}
}
