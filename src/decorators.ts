import { SetMetadata, createParamDecorator } from "@nestjs/common";
import type { CustomDecorator, ExecutionContext } from "@nestjs/common";
import type { Account, BetterAuthOptions, Verification } from "better-auth";
import type { createAuthMiddleware } from "better-auth/api";
import type {
	AuthMethodName,
	PermissionCheck,
	UserSession,
} from "./auth-registry.ts";
import { getRequestFromContext } from "./request.ts";
import {
	AFTER_DATABASE_HOOK_KEY,
	AFTER_HOOK_KEY,
	AUTH_METHODS_KEY,
	BEFORE_DATABASE_HOOK_KEY,
	BEFORE_HOOK_KEY,
	DATABASE_HOOK_KEY,
	HOOK_KEY,
	OPTIONAL_KEY,
	ORG_PERMISSIONS_KEY,
	ORG_ROLES_KEY,
	PERMISSIONS_KEY,
	PUBLIC_KEY,
	REQUIRE_ACTIVE_ORG_KEY,
	ROLES_KEY,
} from "./symbols.ts";

/**
 * Skips authentication. Better Auth is not called, so the handler has no
 * session even when the caller is signed in.
 */
export const Public = (): CustomDecorator<string> =>
	SetMetadata(PUBLIC_KEY, true);

/**
 * Authenticates when it can and lets the request through when it cannot.
 * `@Auth()` is `null` for callers that are not signed in.
 */
export const OptionalAuth = (): CustomDecorator<string> =>
	SetMetadata(OPTIONAL_KEY, true);

/**
 * The only auth methods the route accepts, tried in order.
 * Without it a route accepts the module's `defaultMethods`.
 *
 * @example
 * ```ts
 * @AuthMethods("session", "apiKey")
 * ```
 */
export const AuthMethods = (
	...methods: AuthMethodName[]
): CustomDecorator<string> => SetMetadata(AUTH_METHODS_KEY, methods);

/**
 * Requires one of the roles in `user.role` (admin plugin).
 */
export const Roles = (roles: string[]): CustomDecorator<string> =>
	SetMetadata(ROLES_KEY, roles);

/**
 * Requires an active organization member session, or an organization-owned
 * API key (organization plugin).
 */
export const RequireActiveOrg = (): CustomDecorator<string> =>
	SetMetadata(REQUIRE_ACTIVE_ORG_KEY, true);

/**
 * Requires an active organization member with one of the given roles
 * (organization plugin).
 */
export const OrgRoles = (roles: string[]): CustomDecorator<string> =>
	SetMetadata(ORG_ROLES_KEY, roles);

/**
 * Requires the user to hold the permissions (admin plugin access control).
 *
 * @example
 * ```ts
 * @Permissions({ project: ["create", "update"] })
 * ```
 */
export const Permissions = (
	permissions: PermissionCheck,
): CustomDecorator<string> => SetMetadata(PERMISSIONS_KEY, { permissions });

/**
 * Requires the member of the active organization to hold the permissions
 * (organization plugin access control).
 */
export const OrgPermissions = (
	permissions: PermissionCheck,
): CustomDecorator<string> => SetMetadata(ORG_PERMISSIONS_KEY, permissions);

/**
 * Injects who is calling, as an `AuthContext`.
 */
export const Auth: ReturnType<typeof createParamDecorator> =
	createParamDecorator(
		async (_data: unknown, context: ExecutionContext): Promise<unknown> => {
			const request = await getRequestFromContext(context);
			return request.auth;
		},
	);

/**
 * @deprecated Use `OptionalAuth()`, or `Public()` to skip authentication.
 */
export const AllowAnonymous = OptionalAuth;

/**
 * @deprecated Use `OptionalAuth()` instead.
 */
export const Optional = OptionalAuth;

/**
 * @deprecated Use `Permissions()` instead.
 */
export type UserHasPermissionOptions = {
	userId?: string;
	role?: string;
	permission?: PermissionCheck;
	permissions?: PermissionCheck;
};

/**
 * @deprecated Use `Permissions()` instead.
 */
export const UserHasPermission = ({
	permission,
	permissions,
	...subject
}: UserHasPermissionOptions): CustomDecorator<string> => {
	const resolved = permission ?? permissions;
	if (!resolved) {
		throw new Error(
			"UserHasPermission: Either 'permission' or 'permissions' must be provided",
		);
	}
	return SetMetadata(PERMISSIONS_KEY, { ...subject, permissions: resolved });
};

/**
 * @deprecated Use `OrgPermissions()` instead.
 */
export type MemberHasPermissionOptions = {
	permissions: PermissionCheck;
};

/**
 * @deprecated Use `OrgPermissions()` instead.
 */
export const MemberHasPermission = ({
	permissions,
}: MemberHasPermissionOptions): CustomDecorator<string> => {
	if (!permissions) {
		throw new Error("MemberHasPermission: 'permissions' must be provided");
	}
	return OrgPermissions(permissions);
};

/**
 * @deprecated Use `Auth()` instead.
 */
export const Session: ReturnType<typeof createParamDecorator> =
	createParamDecorator(
		async (_data: unknown, context: ExecutionContext): Promise<unknown> => {
			const request = await getRequestFromContext(context);
			return request.session;
		},
	);

export type AuthHookContext = Parameters<
	Parameters<typeof createAuthMiddleware>[0]
>[0];

/**
 * Runs the method before an auth route, or before every auth route without a path.
 */
export const BeforeHook = (path?: `/${string}`): CustomDecorator<symbol> =>
	SetMetadata(BEFORE_HOOK_KEY, path);

/**
 * Runs the method after an auth route, or after every auth route without a path.
 */
export const AfterHook = (path?: `/${string}`): CustomDecorator<symbol> =>
	SetMetadata(AFTER_HOOK_KEY, path);

/**
 * Marks a provider whose methods use `BeforeHook` or `AfterHook`.
 */
export const Hook = (): ClassDecorator => SetMetadata(HOOK_KEY, true);

export type DatabaseHookModel = "user" | "session" | "account" | "verification";

export type DatabaseHookOperation = "create" | "update" | "delete";

type DatabaseHookModels = {
	user: UserSession["user"];
	session: UserSession["session"];
	account: Account;
	verification: Verification;
};

/**
 * Payload passed as the first argument to a database hook handler.
 * Pass `"update", "before"` for `@BeforeUpdate`, where fields are partial.
 */
export type DatabaseHookPayload<
	Model extends DatabaseHookModel,
	Operation extends DatabaseHookOperation = "create",
	Timing extends "before" | "after" = "after",
> = (Operation extends "update"
	? Timing extends "before"
		? Partial<DatabaseHookModels[Model]>
		: DatabaseHookModels[Model]
	: DatabaseHookModels[Model]) &
	Record<string, unknown>;

/**
 * Context passed as the second argument to a database hook handler.
 */
export type DatabaseHookContext = Parameters<
	NonNullable<
		NonNullable<
			NonNullable<
				NonNullable<BetterAuthOptions["databaseHooks"]>["user"]
			>["create"]
		>["before"]
	>
>[1];

/**
 * Marks a provider whose methods use the database hook decorators.
 */
export const DatabaseHook = (): ClassDecorator =>
	SetMetadata(DATABASE_HOOK_KEY, true);

export const BeforeCreate = (
	model: DatabaseHookModel,
): CustomDecorator<symbol> =>
	SetMetadata(BEFORE_DATABASE_HOOK_KEY, { model, operation: "create" });

export const AfterCreate = (
	model: DatabaseHookModel,
): CustomDecorator<symbol> =>
	SetMetadata(AFTER_DATABASE_HOOK_KEY, { model, operation: "create" });

export const BeforeUpdate = (
	model: DatabaseHookModel,
): CustomDecorator<symbol> =>
	SetMetadata(BEFORE_DATABASE_HOOK_KEY, { model, operation: "update" });

export const AfterUpdate = (
	model: DatabaseHookModel,
): CustomDecorator<symbol> =>
	SetMetadata(AFTER_DATABASE_HOOK_KEY, { model, operation: "update" });

export const BeforeDelete = (
	model: DatabaseHookModel,
): CustomDecorator<symbol> =>
	SetMetadata(BEFORE_DATABASE_HOOK_KEY, { model, operation: "delete" });

export const AfterDelete = (
	model: DatabaseHookModel,
): CustomDecorator<symbol> =>
	SetMetadata(AFTER_DATABASE_HOOK_KEY, { model, operation: "delete" });
