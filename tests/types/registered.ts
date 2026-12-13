import { apiKey } from "@better-auth/api-key";
import { betterAuth } from "better-auth";
import { admin, bearer, jwt, organization } from "better-auth/plugins";
import type {
	AuthContext,
	AuthMethod,
	AuthMethodName,
	AuthService,
	DatabaseHookContext,
	DatabaseHookPayload,
	UserSession,
} from "../../src/index.ts";
import { AuthMethods } from "../../src/index.ts";

const auth = betterAuth({
	plugins: [bearer(), admin(), organization(), jwt(), apiKey()],
});

type ServiceIdentity = { service: string };

declare module "../../src/auth-registry.ts" {
	interface AuthRegistry {
		auth: typeof auth;
		methods: { internal: AuthMethod<ServiceIdentity> };
	}
}

type Expect<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B
	? 1
	: 2
	? true
	: false;

export type Names = Expect<
	Equal<AuthMethodName, "session" | "bearer" | "apiKey" | "jwt" | "internal">
>;

AuthMethods("session", "apiKey", "internal");
// @ts-expect-error the anonymous plugin is not installed
AuthMethods("anonymous");

// @ts-expect-error the methods are required
export type Missing = AuthContext;

export function session(context: AuthContext<"session">) {
	const role: string | null | undefined = context.user.role;
	const organizationId: string | null | undefined =
		context.session.activeOrganizationId;
	return { role, organizationId, method: context.method satisfies "session" };
}

export function key(context: AuthContext<"apiKey">) {
	const owner: string = context.key.referenceId;
	// @ts-expect-error an API key caller has no user
	context.user;
	return owner;
}

export function token(context: AuthContext<"jwt">) {
	const subject: string = context.payload.sub;
	return subject;
}

export function custom(context: AuthContext<"internal">) {
	const service: string = context.service;
	return service;
}

export function narrowed(context: AuthContext<"session" | "apiKey">) {
	if (context.method === "apiKey") return context.key.id;
	return context.user.id;
}

export function service(authService: AuthService, userSession: UserSession) {
	authService.api.verifyApiKey({ body: { key: "key" } });
	authService.api.getActiveMemberRole({ headers: new Headers() });
	return userSession.user.banned;
}

export function databaseHooks(
	createdUser: DatabaseHookPayload<"user">,
	updatedUser: DatabaseHookPayload<"user", "update", "before">,
	sessionRecord: DatabaseHookPayload<"session">,
	accountRecord: DatabaseHookPayload<"account">,
	verificationRecord: DatabaseHookPayload<"verification">,
	context: DatabaseHookContext,
) {
	const email: string = createdUser.email;
	const banned: boolean | null | undefined = createdUser.banned;
	const partialEmail: string | undefined = updatedUser.email;
	const activeOrg: string | null | undefined =
		sessionRecord.activeOrganizationId;
	const providerId: string = accountRecord.providerId;
	const identifier: string = verificationRecord.identifier;
	return {
		email,
		banned,
		partialEmail,
		activeOrg,
		providerId,
		identifier,
		context,
	};
}
