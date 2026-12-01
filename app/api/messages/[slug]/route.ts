import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { handleAPIError } from "@/lib/error-handler";
import logger from "@/lib/logger";
import { getMessageDetail } from "@/lib/message-detail";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { createRequestTiming, serverTimingHeader } from "@/lib/request-timing";

export type { Message } from "@/lib/message-detail";

interface RouteContext {
	params: Promise<{ slug: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
	const requestId = randomUUID();
	const timing = createRequestTiming();
	const response = await readMessage(request, context, timing);
	const timings = timing.snapshot();
	response.headers.set("Server-Timing", serverTimingHeader(timings));
	response.headers.set("X-Message-Request-Id", requestId);
	logger.info("message_api_timing", {
		requestId,
		status: response.status,
		timings,
	});
	return response;
}

async function readMessage(
	request: NextRequest,
	context: RouteContext,
	timing: ReturnType<typeof createRequestTiming>,
) {
	// Extract slug from Next.js route params (proper method for App Router)
	const { slug } = await context.params;

	try {
		// Apply rate limiting for public read endpoint
		const rateLimitResponse = await timing.measure("rate_limit", () =>
			applyRateLimit(RATE_LIMITS.PUBLIC_READ),
		);
		if (rateLimitResponse) return rateLimitResponse;

		logger.info("API Route: Processing request", { url: request.url, slug });

		if (!slug) {
			logger.warn("API Route: Invalid slug (empty)", { url: request.url });
			return NextResponse.json({ error: "Invalid slug" }, { status: 400 });
		}

		const message = await timing.measure("db", () => getMessageDetail(slug));
		if (!message) {
			logger.warn("API Route: Message not found", { slug });
			return NextResponse.json({ error: "Message not found" }, { status: 404 });
		}

		return NextResponse.json(message);
	} catch (error) {
		logger.error("API Route: Error processing request", {
			error: error instanceof Error ? error.message : "Unknown error",
			stack: error instanceof Error ? error.stack : undefined,
			url: request.url,
			slug: slug,
		});
		return handleAPIError(error, `GET /api/messages/[slug] (slug: ${slug})`);
	}
}
