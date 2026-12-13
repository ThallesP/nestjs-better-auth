import type { ModuleMetadata } from "@nestjs/common";
import type { AuthMethodMap, AuthMethodName } from "./auth-registry.ts";

// biome-ignore lint/suspicious/noExplicitAny: every plugin set gives the instance a different type, and none of them should fail to compile here
export type AnyAuth = any;

export type AuthModuleMiddleware = (
	// biome-ignore lint/suspicious/noExplicitAny: public middleware should not force an adapter-specific request type
	req: any,
	// biome-ignore lint/suspicious/noExplicitAny: public middleware should not force an adapter-specific response type
	res: any,
	next: (error?: unknown) => void,
) => void | Promise<void>;

export type AuthModuleOptions = {
	auth: AnyAuth;
	/**
	 * Your own auth methods, by name. A method with a built-in name replaces it.
	 */
	methods?: AuthMethodMap;
	/**
	 * The methods a route accepts when it has no `@AuthMethods()`.
	 * @default ["session"]
	 */
	defaultMethods?: AuthMethodName[];
	/**
	 * The header the `apiKey` method reads.
	 * @default "x-api-key"
	 */
	apiKeyHeader?: string;
	/**
	 * The `configId` of every API key configuration with
	 * `references: "organization"`. Only their keys count as organization-owned.
	 * @default []
	 */
	orgApiKeyConfigIds?: string[];
	/**
	 * Do not serve the Better Auth routes from this application.
	 */
	disableHandler?: boolean;
	/**
	 * Wraps the Better Auth handler, for request-scoped libraries.
	 */
	middleware?: AuthModuleMiddleware;
};

export type AuthModuleExtras = {
	/** @default true */
	isGlobal?: boolean;
	disableGlobalAuthGuard?: boolean;
};

export type AuthModuleAsyncOptions = AuthModuleExtras &
	Pick<ModuleMetadata, "imports"> & {
		// biome-ignore lint/suspicious/noExplicitAny: Nest injection tokens are untyped
		inject?: any[];
		useFactory: (
			// biome-ignore lint/suspicious/noExplicitAny: the injected values are whatever `inject` names
			...args: any[]
		) => AuthModuleOptions | Promise<AuthModuleOptions>;
	};

export const MODULE_OPTIONS_TOKEN = Symbol("AUTH_MODULE_OPTIONS");
