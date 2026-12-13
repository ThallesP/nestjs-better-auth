import type { IncomingHttpHeaders } from "node:http";
import { Inject } from "@nestjs/common";
import type { Auth } from "better-auth";
import { fromNodeHeaders } from "better-auth/node";
import {
	type AuthModuleOptions,
	MODULE_OPTIONS_TOKEN,
} from "./auth-module-options.ts";
import type { RegisteredAuth, UserSession } from "./auth-registry.ts";

type DefaultAuth = unknown extends RegisteredAuth ? Auth : RegisteredAuth;

/**
 * The Better Auth instance, typed from `AuthRegistry` or from the type argument.
 */
export class AuthService<T extends { api: T["api"] } = DefaultAuth> {
	constructor(
		@Inject(MODULE_OPTIONS_TOKEN)
		private readonly options: AuthModuleOptions,
	) {}

	get api(): T["api"] {
		return this.options.auth.api;
	}

	get instance(): T {
		return this.options.auth;
	}

	/**
	 * Reads the session from Node request headers, outside a guarded handler.
	 */
	getSession(headers: IncomingHttpHeaders): Promise<UserSession<T> | null> {
		return this.options.auth.api.getSession({
			headers: fromNodeHeaders(headers),
		});
	}
}
