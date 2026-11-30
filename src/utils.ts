import type { ExecutionContext } from "@nestjs/common";
import type { GqlExecutionContext as GqlExecutionContextType } from "@nestjs/graphql";

let GqlExecutionContext: typeof GqlExecutionContextType | undefined;

async function getGqlExecutionContext(): Promise<
	typeof GqlExecutionContextType
> {
	if (!GqlExecutionContext) {
		GqlExecutionContext = (await import("@nestjs/graphql")).GqlExecutionContext;
	}
	return GqlExecutionContext as typeof GqlExecutionContextType;
}

/**
 * Extracts the request object from either HTTP, GraphQL or WebSocket execution context
 * @param context - The execution context
 * @returns The request object
 */
export async function getRequestFromContext(context: ExecutionContext) {
	const contextType = context.getType<"graphql" | "ws" | "http">();
	if (contextType === "graphql") {
		return (await getGqlExecutionContext()).create(context).getContext().req;
	}

	if (contextType === "ws") {
		return context.switchToWs().getClient();
	}

	return context.switchToHttp().getRequest();
}

/** The parts of an Express, Fastify, Hono or Node response that can add a header */
interface CookieResponse {
	headersSent?: boolean;
	raw?: {
		headersSent?: boolean;
		getHeader?: (name: string) => number | string | string[] | undefined;
	};
	append?: (name: string, value: string) => unknown;
	header?: (
		name: string,
		value: number | string | string[],
		options?: { append: boolean },
	) => unknown;
	appendHeader?: (name: string, value: string) => unknown;
}

// The guard runs more than once for a GraphQL query with several fields
const responsesWithCopiedCookies = new WeakSet<CookieResponse>();

// Fastify sends the `set-cookie` of the reply in place of the one on the Node response, where a middleware
// writes, so that one is copied to the reply
function copyRawCookies(response: CookieResponse): void {
	const cookies = response.raw?.getHeader?.("set-cookie");
	if (cookies === undefined || responsesWithCopiedCookies.has(response)) return;

	response.header?.("set-cookie", cookies);
	responsesWithCopiedCookies.add(response);
}

// Synchronous, and the response is never returned from an `async` function: a Fastify reply is a thenable,
// so awaiting it would wait for the response to be sent and the request would hang
function writeSetCookies(
	response: CookieResponse | undefined,
	cookies: string[],
): void {
	if (!response || response.headersSent || response.raw?.headersSent) return;

	copyRawCookies(response);

	for (const cookie of cookies) {
		if (typeof response.append === "function") {
			// Express
			response.append("set-cookie", cookie);
		} else if (typeof response.header === "function") {
			// Fastify always appends `set-cookie`, Hono does with `append`
			response.header("set-cookie", cookie, { append: true });
		} else if (typeof response.appendHeader === "function") {
			// Node `ServerResponse`
			response.appendHeader("set-cookie", cookie);
		}
	}
}

/**
 * Adds `Set-Cookie` headers to the response of the current request, keeping the ones it already has.
 * Does nothing for a WebSocket message or an RPC call, which have no response, or when the headers of the
 * response are already sent.
 * @param context - The execution context
 * @param cookies - The values of the `Set-Cookie` headers
 */
export async function appendSetCookies(
	context: ExecutionContext,
	cookies: string[],
): Promise<void> {
	if (cookies.length === 0) return;

	const contextType = context.getType<"graphql" | "ws" | "http" | "rpc">();
	if (contextType === "http") {
		writeSetCookies(context.switchToHttp().getResponse(), cookies);
	}

	if (contextType === "graphql") {
		// The name of the response depends on what the GraphQL context of the application holds
		const gqlContext = (await getGqlExecutionContext())
			.create(context)
			.getContext();

		writeSetCookies(
			gqlContext.res ?? gqlContext.reply ?? gqlContext.req?.res,
			cookies,
		);
	}
}
