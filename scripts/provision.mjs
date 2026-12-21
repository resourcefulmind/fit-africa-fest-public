#!/usr/bin/env node
// Creates the Cloudflare resources for staging and production (if missing) and
// writes their ids into wrangler.jsonc in place of the placeholders.
// Safe to re-run: existing resources are found by name and reused.
//
// Needs Wrangler auth: `npx wrangler login`, or CLOUDFLARE_API_TOKEN and
// CLOUDFLARE_ACCOUNT_ID in the environment. See docs/deploy.md.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const CONFIG = new URL("../wrangler.jsonc", import.meta.url);
// Nearest D1 location hint to Lagos.
const D1_LOCATION = "weur";

const resources = [
	{ kind: "d1", name: "fit-africa-fest", placeholder: "00000000-0000-4000-8000-000000000001" },
	{ kind: "d1", name: "fit-africa-fest-staging", placeholder: "00000000-0000-4000-8000-000000000002" },
	{ kind: "kv", name: "fit-africa-fest-media", placeholder: "00000000000040008000000000000001" },
	{ kind: "kv", name: "fit-africa-fest-staging-media", placeholder: "00000000000040008000000000000002" },
];

function wrangler(...args) {
	return execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function parseJsonArray(output) {
	return JSON.parse(output.slice(output.indexOf("["), output.lastIndexOf("]") + 1));
}

function findId(kind, name) {
	if (kind === "d1") {
		return parseJsonArray(wrangler("d1", "list", "--json")).find((db) => db.name === name)?.uuid;
	}
	return parseJsonArray(wrangler("kv", "namespace", "list")).find((ns) => ns.title === name)?.id;
}

function create(kind, name) {
	if (kind === "d1") wrangler("d1", "create", name, "--location", D1_LOCATION);
	else wrangler("kv", "namespace", "create", name);
}

let config = readFileSync(CONFIG, "utf8");

for (const { kind, name, placeholder } of resources) {
	let id = findId(kind, name);
	if (id) {
		console.log(`${kind} ${name}: exists (${id})`);
	} else {
		create(kind, name);
		id = findId(kind, name);
		if (!id) throw new Error(`${kind} ${name}: created but not found in the listing`);
		console.log(`${kind} ${name}: created (${id})`);
	}
	if (config.includes(placeholder)) {
		config = config.replaceAll(placeholder, id);
	} else if (!config.includes(id)) {
		throw new Error(`${kind} ${name}: neither the placeholder nor ${id} is in wrangler.jsonc`);
	}
}

writeFileSync(CONFIG, config);
console.log("wrangler.jsonc now holds the real ids. Run `npm run cf-typegen`, then commit it.");
