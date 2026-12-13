import type { CanActivate, ExecutionContext } from "@nestjs/common";
import {
	ForbiddenException,
	Inject,
	Injectable,
	UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { isAPIError } from "better-auth/api";
import {
	type AuthModuleOptions,
	MODULE_OPTIONS_TOKEN,
} from "./auth-module-options.ts";
import type { PermissionCheck } from "./auth-registry.ts";
import { type Authenticated, Authenticator } from "./authenticator.ts";
import { getRequestFromContext } from "./request.ts";
import {
	AUTH_METHODS_KEY,
	OPTIONAL_KEY,
	ORG_PERMISSIONS_KEY,
	ORG_ROLES_KEY,
	PERMISSIONS_KEY,
	PUBLIC_KEY,
	REQUIRE_ACTIVE_ORG_KEY,
	ROLES_KEY,
} from "./symbols.ts";

type UserPermissions = {
	userId?: string;
	role?: string;
	permissions: PermissionCheck;
};

type Authorization = {
	roles?: string[];
	requireActiveOrg?: boolean;
	orgRoles?: string[];
	permissions?: UserPermissions;
	orgPermissions?: PermissionCheck;
};

/**
 * Authenticates every HTTP, GraphQL and WebSocket handler with the auth
 * methods the route allows, then applies its role and permission decorators.
 */
@Injectable()
export class AuthGuard implements CanActivate {
	private static readonly CONTEXT_TYPES = ["http", "graphql", "ws"];
	private static readonly NOT_MEMBER_STATUSES = [401, 403];

	constructor(
		@Inject(Reflector)
		private readonly reflector: Reflector,
		@Inject(MODULE_OPTIONS_TOKEN)
		private readonly options: AuthModuleOptions,
		@Inject(Authenticator)
		private readonly authenticator: Authenticator,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		if (!AuthGuard.CONTEXT_TYPES.includes(context.getType())) return true;
		if (this.metadata<boolean>(context, PUBLIC_KEY)) return true;

		const { defaultMethods } = this.authenticator;
		const methods =
			this.metadata<string[]>(context, AUTH_METHODS_KEY) ?? defaultMethods;
		const auth = await this.authenticator.authenticate(context, methods);
		const authorization: Authorization = {
			roles: this.metadata(context, ROLES_KEY),
			requireActiveOrg: this.metadata(context, REQUIRE_ACTIVE_ORG_KEY),
			orgRoles: this.metadata(context, ORG_ROLES_KEY),
			permissions: this.metadata(context, PERMISSIONS_KEY),
			orgPermissions: this.metadata(context, ORG_PERMISSIONS_KEY),
		};

		const request = await getRequestFromContext(context);
		request.auth = auth;
		request.session = auth?.session ? auth : null;
		request.user = auth?.user ?? null;

		if (!auth) {
			const isAnonymousAllowed =
				this.metadata<boolean>(context, OPTIONAL_KEY) &&
				Object.values(authorization).every((rule) => rule === undefined);
			if (isAnonymousAllowed) return true;

			throw await this.unauthorized(context);
		}

		const denial = await this.denialOf(auth, authorization, context);
		if (denial) throw await this.forbidden(context, denial);

		return true;
	}

	private metadata<T>(context: ExecutionContext, key: string) {
		return this.reflector.getAllAndOverride<T | undefined>(key, [
			context.getHandler(),
			context.getClass(),
		]);
	}

	private async denialOf(
		auth: Authenticated,
		{
			roles,
			requireActiveOrg,
			orgRoles,
			permissions,
			orgPermissions,
		}: Authorization,
		context: ExecutionContext,
	): Promise<string | null> {
		if (roles && !this.hasRole(auth.user?.role, roles)) {
			return "Insufficient permissions";
		}

		const needsOrganization = requireActiveOrg || orgRoles || orgPermissions;
		if (needsOrganization) {
			const orgDenial = await this.orgDenialOf(
				auth,
				{ requireActiveOrg, orgRoles, orgPermissions },
				context,
			);
			if (orgDenial) return orgDenial;
		}

		if (permissions) {
			const headers = await this.authenticator.credentials(context, auth);
			if (!(await this.hasPermissions(auth, headers, permissions))) {
				return "Insufficient permissions";
			}
		}

		return null;
	}

	private async orgDenialOf(
		auth: Authenticated,
		{
			requireActiveOrg,
			orgRoles,
			orgPermissions,
		}: Pick<Authorization, "requireActiveOrg" | "orgRoles" | "orgPermissions">,
		context: ExecutionContext,
	): Promise<string | null> {
		if (auth.key) {
			if (orgRoles?.length) return "Insufficient permissions";
			if (!(await this.isOrganizationKey(auth.key))) {
				return "Active organization is required";
			}
			if (
				orgPermissions &&
				!this.keyAllows(auth.key.permissions, orgPermissions)
			) {
				return "Insufficient permissions";
			}

			return null;
		}

		if (!auth.session?.activeOrganizationId) {
			return "Active organization is required";
		}

		const headers = await this.authenticator.credentials(context, auth);
		const requiredRoles = orgRoles ?? (requireActiveOrg ? [] : undefined);
		if (requiredRoles && !(await this.hasOrgRole(headers, requiredRoles))) {
			return "Insufficient permissions";
		}

		if (
			orgPermissions &&
			!(await this.hasOrgPermissions(headers, orgPermissions))
		) {
			return "Insufficient permissions";
		}

		return null;
	}

	private async isOrganizationKey(key: NonNullable<Authenticated["key"]>) {
		if (!key.referenceId) return false;

		const { adapter } = await this.options.auth.$context;
		const organization = await adapter
			.findOne({
				model: "organization",
				where: [{ field: "id", value: key.referenceId }],
			})
			.catch(() => null);

		return Boolean(organization);
	}

	private hasRole(role: string | string[] | undefined, required: string[]) {
		if (!role) return false;

		const roles = Array.isArray(role) ? role : role.split(",");

		return roles.some((held) => required.includes(held.trim()));
	}

	private async hasOrgRole(headers: Headers, required: string[]) {
		const { api } = this.options.auth;
		const member = await api
			.getActiveMemberRole({ headers })
			.catch(AuthGuard.nullWhenNotMember);
		if (!member) return false;
		if (!required.length) return true;

		return this.hasRole(member.role, required);
	}

	private async hasPermissions(
		auth: Authenticated,
		headers: Headers,
		{ userId = auth.user?.id, role, permissions }: UserPermissions,
	) {
		if (auth.key) return this.keyAllows(auth.key.permissions, permissions);
		if (!userId) return false;

		const { api } = this.options.auth;
		const { success } = await api.userHasPermission({
			headers: auth.session ? headers : undefined,
			body: { userId, role, permissions },
		});

		return success;
	}

	private keyAllows(
		granted: PermissionCheck | null | undefined,
		required: PermissionCheck,
	) {
		return Object.entries(required).every(([resource, actions]) =>
			actions.every((action) => granted?.[resource]?.includes(action)),
		);
	}

	private async hasOrgPermissions(
		headers: Headers,
		permissions: PermissionCheck,
	) {
		const { api } = this.options.auth;
		const result = await api
			.hasPermission({ headers, body: { permissions } })
			.catch(AuthGuard.nullWhenNotMember);

		return result?.success === true;
	}

	private static nullWhenNotMember(error: unknown) {
		if (!isAPIError(error)) throw error;
		if (!AuthGuard.NOT_MEMBER_STATUSES.includes(error.statusCode)) throw error;

		return null;
	}

	private async unauthorized(context: ExecutionContext) {
		if (context.getType() !== "ws") return new UnauthorizedException();

		return new (await this.wsException())("UNAUTHORIZED");
	}

	private async forbidden(context: ExecutionContext, message: string) {
		if (context.getType() !== "ws") return new ForbiddenException(message);

		return new (await this.wsException())("FORBIDDEN");
	}

	private async wsException() {
		const websockets = await import("@nestjs/websockets").catch(() => {
			throw new Error(
				"@nestjs/websockets is required for WebSocket support. Please install it: npm install @nestjs/websockets @nestjs/platform-socket.io",
			);
		});

		return websockets.WsException;
	}
}
