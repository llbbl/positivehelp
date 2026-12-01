/** @vitest-environment node */
import type { ResultSet } from "@libsql/client";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/messages/[slug]/route";
import client from "@/lib/db";
import logger from "@/lib/logger";
import { applyRateLimit } from "@/lib/rate-limit";

vi.mock("@/lib/db", () => ({ default: { execute: vi.fn() } }));
vi.mock("@/lib/logger", () => ({
	default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/rate-limit", () => ({
	applyRateLimit: vi.fn(),
	RATE_LIMITS: { PUBLIC_READ: {} },
}));

let now: number;
const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const result = (rows: unknown[]) => ({ rows }) as ResultSet;
const request = () =>
	new NextRequest(
		"https://positive.help/api/messages/example?private=not-for-timing",
		{ headers: { "X-Message-Request-Id": "untrusted-id" } },
	);
const run = (slug = "example") =>
	GET(request(), { params: Promise.resolve({ slug }) });
const detail = {
	id: 4,
	text: "Keep going",
	date: "2026-10-20",
	url: "example",
	authors: '[{"id":2,"name":"Anonymous"}]',
};

beforeEach(() => {
	vi.resetAllMocks();
	now = 100;
	vi.spyOn(performance, "now").mockImplementation(() => now);
	vi.mocked(applyRateLimit).mockImplementation(async () => {
		await Promise.resolve();
		now += 5;
		return null;
	});
	vi.mocked(client.execute).mockImplementation(async () => {
		await Promise.resolve();
		now += 11;
		return result([{ ...detail, prevSlug: "before", nextSlug: null }]);
	});
});
afterEach(() => vi.restoreAllMocks());

describe("message detail timing", () => {
	it("measures awaited reads, retains the response, and correlates with a generated ID", async () => {
		const response = await run();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			...detail,
			authors: [{ id: 2, name: "Anonymous" }],
			navigation: { prevSlug: "before", nextSlug: null },
		});
		expect(response.headers.get("Server-Timing")).toBe(
			"rate_limit;dur=5.0, db;dur=11.0, total;dur=16.0",
		);
		const requestId = response.headers.get("X-Message-Request-Id");
		expect(requestId).toMatch(uuid);
		expect(logger.info).toHaveBeenCalledWith("message_api_timing", {
			requestId,
			status: 200,
			timings: {
				rate_limit: 5,
				db: 11,
				total: 16,
			},
		});
		expect(client.execute).toHaveBeenCalledTimes(1);
		expect(client.execute).toHaveBeenCalledWith(
			expect.objectContaining({ args: ["example"] }),
		);
	});

	it("rejects an empty slug before querying the database", async () => {
		const response = await run("");
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: "Invalid slug" });
		expect(response.headers.get("Server-Timing")).toBe(
			"rate_limit;dur=5.0, total;dur=5.0",
		);
		expect(client.execute).not.toHaveBeenCalled();
	});

	it("preserves rate-limit status, body, and retry headers without querying the DB", async () => {
		vi.mocked(applyRateLimit).mockImplementation(async () => {
			now += 7;
			return NextResponse.json(
				{ error: "Too many requests" },
				{
					status: 429,
					headers: { "Retry-After": "12", "X-RateLimit-Remaining": "0" },
				},
			);
		});
		const response = await run();
		expect(response.status).toBe(429);
		expect(await response.json()).toEqual({ error: "Too many requests" });
		expect(response.headers.get("Retry-After")).toBe("12");
		expect(response.headers.get("X-RateLimit-Remaining")).toBe("0");
		expect(response.headers.get("Server-Timing")).toBe(
			"rate_limit;dur=7.0, total;dur=7.0",
		);
		expect(client.execute).not.toHaveBeenCalled();
	});

	it("keeps timing and IDs isolated between requests, including a missing message", async () => {
		const first = await run();
		vi.mocked(client.execute).mockImplementationOnce(async () => {
			now += 19;
			return result([]);
		});
		const missing = await run("missing");
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ error: "Message not found" });
		expect(missing.headers.get("Server-Timing")).toBe(
			"rate_limit;dur=5.0, db;dur=19.0, total;dur=24.0",
		);
		expect(missing.headers.get("X-Message-Request-Id")).toMatch(uuid);
		expect(missing.headers.get("X-Message-Request-Id")).not.toBe(
			first.headers.get("X-Message-Request-Id"),
		);
		expect(client.execute).toHaveBeenCalledTimes(2);
	});

	it("records a failed read's wait without putting error details in timing", async () => {
		vi.mocked(client.execute).mockImplementationOnce(async () => {
			await Promise.resolve();
			now += 23;
			throw new Error("private database error");
		});
		const response = await run();
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: "Internal server error" });
		expect(response.headers.get("Server-Timing")).toBe(
			"rate_limit;dur=5.0, db;dur=23.0, total;dur=28.0",
		);
		const requestId = response.headers.get("X-Message-Request-Id");
		expect(requestId).toMatch(uuid);
		expect(client.execute).toHaveBeenCalledTimes(1);
		expect(logger.info).toHaveBeenCalledWith("message_api_timing", {
			requestId,
			status: 500,
			timings: { rate_limit: 5, db: 23, total: 28 },
		});
	});
});
