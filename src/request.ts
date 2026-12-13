import type { ExecutionContext } from "@nestjs/common";
import type { GqlExecutionContext as GqlExecutionContextType } from "@nestjs/graphql";

let GqlExecutionContext: typeof GqlExecutionContextType | undefined;

async function getGqlExecutionContext(context: ExecutionContext) {
	GqlExecutionContext ??= (await import("@nestjs/graphql")).GqlExecutionContext;

	return GqlExecutionContext.create(context);
}

export async function getRequestFromContext(context: ExecutionContext) {
	const contextType = context.getType<"graphql" | "ws" | "http">();
	if (contextType === "graphql") {
		return (await getGqlExecutionContext(context)).getContext().req;
	}

	if (contextType === "ws") {
		return context.switchToWs().getClient();
	}

	return context.switchToHttp().getRequest();
}

export async function useResponseFromContext(
	context: ExecutionContext,
	use: (response: unknown) => void,
): Promise<void> {
	const contextType = context.getType<"graphql" | "ws" | "http">();
	if (contextType === "ws") return;
	if (contextType === "http") return use(context.switchToHttp().getResponse());

	const { res, reply, req } = (
		await getGqlExecutionContext(context)
	).getContext();
	const response = res ?? reply ?? req?.res;
	if (response) use(response);
}

export async function getSharedSessionScope(
	context: ExecutionContext,
): Promise<object | null> {
	const contextType = context.getType<"graphql" | "ws" | "http">();
	if (contextType === "ws") return null;
	if (contextType === "http") return context.switchToHttp().getRequest();

	const gqlContext = await getGqlExecutionContext(context);
	if (gqlContext.getInfo().operation.operation !== "query") return null;

	return gqlContext.getContext();
}
