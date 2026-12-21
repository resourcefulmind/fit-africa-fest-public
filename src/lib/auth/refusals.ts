/**
 * The plain-text replies a signed-in volunteer gets when a page is not theirs
 * to use, worded so someone on a phone knows where to go next.
 */

const TEXT = { "Content-Type": "text/plain; charset=utf-8" };

export const FORBIDDEN_TEXT = "This page is not open to your role. Go back to your staff home.";

export const SALE_NOT_FOUND_TEXT = "This sale is not on your list. Go back to Your sales.";

/** 403: signed in, but this page or action is not for this role. */
export function forbidden(): Response {
	return new Response(FORBIDDEN_TEXT, { status: 403, headers: TEXT });
}

/** 404 on a Sale page: not a sale this Rep can see. */
export function saleNotFound(): Response {
	return new Response(SALE_NOT_FOUND_TEXT, { status: 404, headers: TEXT });
}
