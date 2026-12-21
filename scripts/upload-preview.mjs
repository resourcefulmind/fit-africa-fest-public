#!/usr/bin/env node
// Uploads the current build as a new version of the Worker it was built for
// (no traffic moves) with a per-branch preview alias:
//   https://<branch>-fit-africa-fest-staging.<subdomain>.workers.dev
// Workers Builds runs this as the staging Worker's non-production branch
// deploy command; the branch comes from WORKERS_CI_BRANCH.
import { execFileSync } from "node:child_process";

const WORKER = "fit-africa-fest-staging";
const branch = process.env.WORKERS_CI_BRANCH ?? execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" });

function previewAlias(branchName, workerName = WORKER) {
	// Lowercase letters, digits and dashes, starting with a letter; alias plus
	// Worker name must fit a 63-character DNS label.
	const max = 63 - workerName.length - 1;
	const alias = branchName
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^[^a-z]+/, "")
		.slice(0, max)
		.replace(/-+$/, "");
	return alias || "preview";
}

const alias = previewAlias(branch);
console.log(`Uploading a preview version with alias "${alias}"`);
execFileSync("npx", ["wrangler", "versions", "upload", "--preview-alias", alias], { stdio: "inherit" });
