import { Inject, Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { fromNodeHeaders } from "better-auth/node";
import {
	type AuthModuleOptions,
	MODULE_OPTIONS_TOKEN,
} from "./auth-module-options.ts";
import type {
	AuthMethodInput,
	AuthMethodMap,
	PermissionCheck,
	UserSession,
} from "./auth-registry.ts";
import {
	getRequestFromContext,
	useResponseFromContext,
	getSharedSessionScope,
} from "./request.ts";

type Credential = "cookie" | "authorization";

type SessionRead = UserSession & { user: { isAnonymous?: boolean | null } };

type SessionReads = Partial<Record<Credential, Promise<SessionRead | null>>>;

export type Authenticated = {
	method: string;
	user?: { id: string; role?: string | string[] };
	session?: { activeOrganizationId?: string };
	key?: {
		configId?: string | null;
		referenceId?: string;
		permissions?: PermissionCheck | null;
	};
};

@Injectable()
export class Authenticator {
	readonly defaultMethods: string[];

	private readonly methods: AuthMethodMap;
	private readonly apiKeyHeader: string;
	private readonly sessionReads = new WeakMap<object, SessionReads>();
	private readonly sessionCredentials = new WeakMap<object, Credential>();

	constructor(
		@Inject(MODULE_OPTIONS_TOKEN)
		private readonly options: AuthModuleOptions,
		@Inject(HttpAdapterHost)
		private readonly adapterHost: HttpAdapterHost,
	) {
		const { plugins = [] } = options.auth.options;
		const pluginIds: string[] = plugins.map(({ id }: { id: string }) => id);
		const {
			apiKeyHeader = "x-api-key",
			defaultMethods = ["session"],
			methods,
		} = options;

		this.apiKeyHeader = apiKeyHeader;
		this.defaultMethods = defaultMethods;
		this.methods = { ...this.installedMethods(pluginIds), ...methods };
	}

	async authenticate(
		context: ExecutionContext,
		names: string[],
	): Promise<Authenticated | null> {
		const input: AuthMethodInput = {
			context,
			headers: await this.headers(context),
			getSession: () => this.anySession(input),
		};

		for (const name of names) {
			const method = this.methods[name];
			if (!method) throw this.unknownMethod(name);

			const authenticated = await method(input);
			if (authenticated) {
				const result: Authenticated = { ...authenticated, method: name };
				const credential = this.sessionCredentials.get(authenticated);
				if (credential) this.sessionCredentials.set(result, credential);
				return result;
			}
		}

		return null;
	}

	/**
	 * The request headers reduced to the credential the method authenticated
	 * with, so a later Better Auth call resolves the same caller.
	 */
	async credentials(context: ExecutionContext, auth: Authenticated) {
		const headers = await this.headers(context);
		const credential = this.sessionCredentials.get(auth);
		if (credential) return this.only(headers, credential);
		if (auth.method === "session") return this.only(headers, "cookie");
		if (auth.method === "bearer") return this.only(headers, "authorization");

		return headers;
	}

	private async headers(context: ExecutionContext) {
		const request = await getRequestFromContext(context);

		return fromNodeHeaders(request.headers ?? request.handshake?.headers ?? {});
	}

	private only(headers: Headers, credential: Credential) {
		const credentials = new Headers(headers);
		credentials.delete(credential === "cookie" ? "authorization" : "cookie");
		if (this.apiKeyHeader.toLowerCase() !== credential) {
			credentials.delete(this.apiKeyHeader);
		}

		return credentials;
	}

	private installedMethods(pluginIds: string[]): AuthMethodMap {
		const methods: AuthMethodMap = {
			session: (input) => this.namedSession(input, "cookie"),
		};

		if (pluginIds.includes("bearer")) {
			methods.bearer = (input) => this.namedSession(input, "authorization");
		}
		if (pluginIds.includes("anonymous")) {
			methods.anonymous = (input) => this.anonymousSession(input);
		}
		if (pluginIds.includes("api-key")) {
			methods.apiKey = (input) => this.apiKey(input);
		}
		if (pluginIds.includes("jwt")) {
			methods.jwt = (input) => this.jwt(input);
		}

		return methods;
	}

	private unknownMethod(name: string) {
		const available = Object.keys(this.methods).join(", ");

		return new Error(
			`Auth method "${name}" is not available (available: ${available}). Install its Better Auth plugin or add it to "methods" in AuthModule.forRoot().`,
		);
	}

	private async namedSession(input: AuthMethodInput, credential: Credential) {
		const session = await this.readSession(input, credential);
		if (!session || session.user.isAnonymous) return null;

		return session;
	}

	private async anonymousSession(input: AuthMethodInput) {
		const session = await this.anySession(input);
		if (!session?.user.isAnonymous) return null;

		return session;
	}

	private async anySession(input: AuthMethodInput) {
		return (
			(await this.readSession(input, "cookie")) ??
			(await this.readSession(input, "authorization"))
		);
	}

	private async apiKey({ headers }: AuthMethodInput) {
		const key = headers.get(this.apiKeyHeader);
		if (!key) return null;

		const verified = await this.options.auth.api.verifyApiKey({
			body: { key },
		});
		if (!verified.valid) return null;

		return { key: verified.key };
	}

	private async jwt({ headers }: AuthMethodInput) {
		const token = this.bearerToken(headers);
		if (!token) return null;

		const { payload } = await this.options.auth.api.verifyJWT({
			body: { token },
		});
		if (!payload) return null;

		return { payload };
	}

	private bearerToken(headers: Headers) {
		const [scheme, token] = (headers.get("authorization") ?? "").split(" ");
		if (scheme.toLowerCase() !== "bearer") return null;

		return token;
	}

	private async readSession(input: AuthMethodInput, credential: Credential) {
		const scope = (await getSharedSessionScope(input.context)) ?? input;
		const reads = this.sessionReads.get(scope) ?? {};
		this.sessionReads.set(scope, reads);

		reads[credential] ??= this.fetchSession(input, credential);

		const session = await reads[credential];
		if (session) this.sessionCredentials.set(session, credential);

		return session;
	}

	private async fetchSession(
		{ headers, context }: AuthMethodInput,
		credential: Credential,
	): Promise<SessionRead | null> {
		if (!headers.has(credential)) return null;
		if (credential === "authorization" && !this.bearerToken(headers)) {
			return null;
		}

		const { headers: responseHeaders, response: session } =
			await this.options.auth.api.getSession({
				headers: this.only(headers, credential),
				returnHeaders: true,
			});

		const { httpAdapter } = this.adapterHost;
		await useResponseFromContext(context, (response) => {
			for (const cookie of responseHeaders.getSetCookie()) {
				httpAdapter.appendHeader(response, "set-cookie", cookie);
			}
		});

		return session;
	}
}
