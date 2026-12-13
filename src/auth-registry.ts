import type { ExecutionContext } from "@nestjs/common";
import type { getSession } from "better-auth/api";

/**
 * Augment this interface once to type the whole library from your Better Auth
 * instance and your custom auth methods.
 *
 * @example
 * ```ts
 * declare module "@thallesp/nestjs-better-auth" {
 *   interface AuthRegistry {
 *     auth: typeof auth;
 *     methods: typeof methods;
 *   }
 * }
 * ```
 */
// biome-ignore lint/suspicious/noEmptyInterface: applications augment it, which a type alias does not allow
export interface AuthRegistry {}

export type RegisteredAuth = AuthRegistry extends { auth: infer A }
	? A
	: unknown;

type RegisteredMethods = AuthRegistry extends { methods: infer M }
	? M
	: Record<never, never>;

export type BaseUserSession = NonNullable<
	Awaited<ReturnType<ReturnType<typeof getSession>>>
>;

/**
 * The session Better Auth returns, typed from the registered auth instance.
 */
export type UserSession<T = RegisteredAuth> = T extends {
	$Infer: { Session: infer S };
}
	? S
	: BaseUserSession & {
			user: BaseUserSession["user"] & {
				role?: string | string[];
			};
			session: BaseUserSession["session"] & {
				activeOrganizationId?: string;
			};
		};

export type AuthMethodInput = {
	headers: Headers;
	context: ExecutionContext;
	getSession: () => Promise<UserSession | null>;
};

/**
 * An auth method says who is calling, or `null` when the request is not its.
 */
export type AuthMethod<T extends object = object> = (
	input: AuthMethodInput,
) => T | null | Promise<T | null>;

export type AuthMethodMap = Record<string, AuthMethod>;

export type PermissionCheck = Record<string, string[]>;

export type ApiKeyRecord = {
	id: string;
	configId: string;
	referenceId: string;
	permissions?: PermissionCheck | null;
	metadata?: Record<string, unknown> | null;
};

type PluginId = RegisteredAuth extends { options: { plugins?: infer P } }
	? NonNullable<P> extends ReadonlyArray<{ id: infer I }>
		? I
		: never
	: string;

type PluginMethodIds = {
	bearer: "bearer";
	apiKey: "api-key";
	jwt: "jwt";
	anonymous: "anonymous";
};

type PluginMethodName = {
	[K in keyof PluginMethodIds]: PluginMethodIds[K] extends PluginId ? K : never;
}[keyof PluginMethodIds];

/**
 * `"session"`, the methods of the installed Better Auth plugins, and the custom
 * methods registered in `AuthRegistry`.
 */
export type AuthMethodName =
	| "session"
	| PluginMethodName
	| (keyof RegisteredMethods & string);

type ApiKeyOf<A> = A extends {
	api: { verifyApiKey: (...args: never[]) => Promise<{ key: infer K }> };
}
	? NonNullable<K>
	: ApiKeyRecord;

type JwtPayloadOf<A> = A extends {
	api: { verifyJWT: (...args: never[]) => Promise<{ payload: infer P }> };
}
	? NonNullable<P>
	: Record<string, unknown>;

type BuiltInContexts = {
	session: UserSession & { method: "session" };
	bearer: UserSession & { method: "bearer" };
	anonymous: UserSession & { method: "anonymous" };
	apiKey: { method: "apiKey"; key: ApiKeyOf<RegisteredAuth> };
	jwt: { method: "jwt"; payload: JwtPayloadOf<RegisteredAuth> };
};

type CustomContexts = {
	[K in keyof RegisteredMethods & string]: RegisteredMethods[K] extends (
		...args: never[]
	) => infer R
		? NonNullable<Awaited<R>> & { method: K }
		: never;
};

type AuthContexts = Omit<BuiltInContexts, keyof CustomContexts> &
	CustomContexts;

/**
 * What `@Auth()` injects. Name the methods the route allows and narrow on
 * `auth.method` when there is more than one.
 *
 * @example
 * ```ts
 * @AuthMethods("session", "apiKey")
 * @Get("items")
 * items(@Auth() auth: AuthContext<"session" | "apiKey">) {
 *   if (auth.method === "apiKey") return auth.key;
 *   return auth.user;
 * }
 * ```
 */
export type AuthContext<M extends AuthMethodName> = AuthContexts[M];
