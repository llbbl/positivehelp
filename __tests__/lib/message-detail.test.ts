/** @vitest-environment node */
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import client from "@/lib/db";
import { getMessageDetail } from "@/lib/message-detail";

vi.mock("@/lib/db", async () => ({
	default: (await import("@libsql/client")).createClient({ url: ":memory:" }),
}));

const middle = "It's-a-good-day";
const author = { id: 2, name: 'Lee, "J."' };

beforeEach(async () => {
	await client.executeMultiple(`
		CREATE TABLE messages (id INTEGER PRIMARY KEY, msg TEXT, slug TEXT UNIQUE, date NUMERIC);
		CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT);
		CREATE TABLE message_authors (messageId INTEGER, authorId INTEGER, PRIMARY KEY (messageId, authorId));
		INSERT INTO messages VALUES (3, 'Begin', 'first', '2026-12-01'), (21, 'Finish', 'last', '2026-12-01');
		INSERT INTO authors VALUES (8, 'Zed');
		INSERT INTO message_authors VALUES (10, 8), (10, 2), (21, 8);
	`);
	await client.execute({
		sql: "INSERT INTO messages VALUES (10, ?, ?, ?)",
		args: ["Today's message!", middle, "2026-12-01"],
	});
	await client.execute({
		sql: "INSERT INTO authors VALUES (?, ?)",
		args: [author.id, author.name],
	});
});
afterEach(async () => {
	await client.executeMultiple(
		"DROP TABLE message_authors; DROP TABLE authors; DROP TABLE messages",
	);
});
afterAll(() => client.close());

it("reads the nearest IDs across gaps and preserves the detail and author order", async () => {
	expect(await getMessageDetail(middle)).toEqual({
		id: 10,
		text: "Today's message!",
		url: middle,
		date: "2026-12-01",
		authors: [author, { id: 8, name: "Zed" }],
		navigation: { prevSlug: "first", nextSlug: "last" },
	});
	expect(await getMessageDetail("first")).toMatchObject({
		authors: [],
		navigation: { prevSlug: null, nextSlug: middle },
	});
	expect(await getMessageDetail("last")).toMatchObject({
		authors: [{ id: 8, name: "Zed" }],
		navigation: { prevSlug: middle, nextSlug: null },
	});
	expect(await getMessageDetail("missing")).toBeNull();
});

it("sees a newly inserted neighbor immediately, even when its slug is null", async () => {
	await client.execute("DELETE FROM messages WHERE id <> 10");
	expect((await getMessageDetail(middle))?.navigation).toEqual({
		prevSlug: null,
		nextSlug: null,
	});
	await client.execute("INSERT INTO messages (id, slug) VALUES (40, 'newer')");
	expect((await getMessageDetail(middle))?.navigation.nextSlug).toBe("newer");
	await client.execute("INSERT INTO messages (id, slug) VALUES (30, NULL)");
	expect((await getMessageDetail(middle))?.navigation.nextSlug).toBeNull();
	expect((await getMessageDetail("newer"))?.navigation.prevSlug).toBeNull();
});
