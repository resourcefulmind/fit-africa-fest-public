/**
 * The Door phone's own copy of the Door list and its Check-ins, in IndexedDB
 * (ADR 0002), so the gate works with no signal. Browser only.
 */
import type { KnownCheckIn } from "./checkins";
import type { CheckInRecord, DoorEntry, Part } from "./rules";

const NAME = "faf-door";

/** A Check-in this phone recorded, and whether the server has it yet. */
export interface CheckIn extends CheckInRecord {
	/** Missing on Check-ins recorded before sync existed, which then send. */
	synced?: boolean;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
	opening ??= new Promise((resolve, reject) => {
		// Version 2 (#19) adds `seen`, other phones' Check-ins from the server.
		const request = indexedDB.open(NAME, 2);
		request.onupgradeneeded = (event) => {
			const db = request.result;
			if (event.oldVersion < 1) {
				db.createObjectStore("entries", { keyPath: "code" });
				db.createObjectStore("checkins", { keyPath: ["part", "code"] });
				db.createObjectStore("meta");
			}
			if (event.oldVersion < 2) db.createObjectStore("seen", { keyPath: ["part", "code"] });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	return opening;
}

const done = (tx: IDBTransaction) =>
	new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = tx.onabort = () => reject(tx.error);
	});

const result = <T>(request: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

/** This phone's id, made the first time it is asked for and kept until the phone is wiped. */
export async function deviceId(): Promise<string> {
	const tx = (await open()).transaction("meta", "readwrite");
	const meta = tx.objectStore("meta");
	let id = (await result(meta.get("device"))) as string | undefined;
	if (!id) {
		id = crypto.randomUUID();
		meta.put(id, "device");
	}
	await done(tx);
	return id;
}

/**
 * Replaces the whole list with the one the server read at `at`, and the
 * other phones' Check-ins with the ones it keeps. A Check-in of this phone's
 * that the server keeps is marked sent.
 */
export async function replaceList(entries: DoorEntry[], at: number, known: KnownCheckIn[], device: string): Promise<void> {
	const tx = (await open()).transaction(["entries", "meta", "seen", "checkins"], "readwrite");
	const store = tx.objectStore("entries");
	store.clear();
	for (const entry of entries) store.put(entry);
	const seen = tx.objectStore("seen");
	seen.clear();
	const mine = tx.objectStore("checkins");
	for (const k of known) {
		if (k.device === device) mine.put({ part: k.part, code: k.code, at: k.at, synced: true } satisfies CheckIn);
		else seen.put({ part: k.part, code: k.code, at: k.at } satisfies CheckInRecord);
	}
	tx.objectStore("meta").put(at, "listAt");
	return done(tx);
}

/** Every entry on the phone, for search. */
export async function allEntries(): Promise<DoorEntry[]> {
	const store = (await open()).transaction("entries").objectStore("entries");
	return result(store.getAll() as IDBRequest<DoorEntry[]>);
}

/** Adds or updates entries the server sent for one code. */
export async function putEntries(entries: DoorEntry[]): Promise<void> {
	const tx = (await open()).transaction("entries", "readwrite");
	for (const entry of entries) tx.objectStore("entries").put(entry);
	return done(tx);
}

/** The entries whose code starts with `prefix`, at most two. */
export async function findEntries(prefix: string): Promise<DoorEntry[]> {
	const store = (await open()).transaction("entries").objectStore("entries");
	return result(store.getAll(IDBKeyRange.bound(prefix, `${prefix}￿`), 2) as IDBRequest<DoorEntry[]>);
}

/** How many people the list holds and when the server read it, or null before the first download. */
export async function listInfo(): Promise<{ size: number; at: number } | null> {
	const tx = (await open()).transaction(["entries", "meta"]);
	const [size, at] = await Promise.all([result(tx.objectStore("entries").count()), result(tx.objectStore("meta").get("listAt"))]);
	return typeof at === "number" ? { size, at } : null;
}

const earliest = (...ats: (number | undefined)[]) => {
	const known = ats.filter((a): a is number => a !== undefined);
	return known.length > 0 ? Math.min(...known) : null;
};

/**
 * Records a Check-in of `code` to `part` unless this phone already knows of
 * one, its own or another phone's, in one transaction; `synced` when the
 * server took it already (a claim). Returns when the earlier one was, or null
 * when this one is the Check-in.
 */
export async function checkIn(part: Part, code: string, at: number, { synced = false } = {}): Promise<number | null> {
	const tx = (await open()).transaction(["checkins", "seen"], "readwrite");
	const store = tx.objectStore("checkins");
	const [mine, seen] = await Promise.all([result(store.get([part, code])), result(tx.objectStore("seen").get([part, code]))]);
	const earlier = earliest((mine as CheckIn | undefined)?.at, (seen as CheckInRecord | undefined)?.at);
	if (earlier === null) store.add({ part, code, at, synced } satisfies CheckIn);
	await done(tx);
	return earlier;
}

/** Notes another phone's Check-in that a claim turned up. */
export async function noteSeen(part: Part, code: string, at: number): Promise<void> {
	const tx = (await open()).transaction("seen", "readwrite");
	tx.objectStore("seen").put({ part, code, at } satisfies CheckInRecord);
	return done(tx);
}

/** When `code` checked in to `part`, on this phone or, as far as this phone knows, another; or null. */
export async function checkedInAt(part: Part, code: string): Promise<number | null> {
	const tx = (await open()).transaction(["checkins", "seen"]);
	const [mine, seen] = await Promise.all([result(tx.objectStore("checkins").get([part, code])), result(tx.objectStore("seen").get([part, code]))]);
	return earliest((mine as CheckIn | undefined)?.at, (seen as CheckInRecord | undefined)?.at);
}

/** This phone's Check-ins the server does not have yet. */
export async function unsynced(): Promise<CheckIn[]> {
	const store = (await open()).transaction("checkins").objectStore("checkins");
	return ((await result(store.getAll())) as CheckIn[]).filter((c) => !c.synced);
}

/** Marks `sent` as on the server. */
export async function markSynced(sent: CheckInRecord[]): Promise<void> {
	const tx = (await open()).transaction("checkins", "readwrite");
	const store = tx.objectStore("checkins");
	for (const c of sent) store.put({ part: c.part, code: c.code, at: c.at, synced: true } satisfies CheckIn);
	return done(tx);
}

/** How many Check-ins to `part` this phone has recorded. */
export async function checkInCount(part: Part): Promise<number> {
	const store = (await open()).transaction("checkins").objectStore("checkins");
	return result(store.count(IDBKeyRange.bound([part, ""], [part, "￿"])));
}

/** Deletes the list and every Check-in from this phone: on sign-out and once Door sessions end. */
export async function wipe(): Promise<void> {
	if (opening) (await opening).close();
	opening = null;
	await new Promise<void>((resolve) => {
		const request = indexedDB.deleteDatabase(NAME);
		request.onsuccess = request.onerror = request.onblocked = () => resolve();
	});
}
