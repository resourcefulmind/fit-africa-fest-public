// Stand-in main module for the Workers test pool. The real entry point is the
// Astro adapter's server, which only exists inside an Astro build, so tests
// import modules from src/ directly and reach bindings through
// `cloudflare:workers`.
export default {
	fetch(): Response {
		return new Response(null, { status: 404 });
	},
} satisfies ExportedHandler;
