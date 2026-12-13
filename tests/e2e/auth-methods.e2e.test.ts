import "reflect-metadata";
import { apiKey } from "@better-auth/api-key";
import {
	Controller,
	type ExecutionContext,
	ForbiddenException,
	Get,
	type INestApplication,
	Module,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { betterAuth } from "better-auth";
import {
	admin,
	anonymous,
	bearer,
	jwt,
	organization,
} from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import request from "supertest";
import {
	Auth,
	type AuthContext,
	AuthGuard,
	type AuthMethodInput,
	type AuthMethodName,
	AuthMethods,
	AuthModule,
	type AuthModuleOptions,
	AuthService,
	OptionalAuth,
	OrgPermissions,
	OrgRoles,
	Permissions,
	Public,
	Roles,
} from "../../src/index.ts";
import { createTestApplication } from "../shared/http-adapter.ts";

const orgAc = createAccessControl({
	apiKey: ["create", "read", "update", "delete"],
	task: ["read", "create"],
});
const orgOwnerRole = orgAc.newRole({
	apiKey: ["create", "read", "update", "delete"],
	task: ["read", "create"],
});
const orgViewerRole = orgAc.newRole({ task: ["read"] });

const methods = {
	internal: ({ headers }: AuthMethodInput) => {
		const token = headers.get("x-internal-token");
		if (token === "revoked") {
			throw new ForbiddenException("Token revoked");
		}
		if (token !== "internal-secret") return null;

		return { service: "billing" };
	},
};

declare module "../../src/auth-registry.ts" {
	interface AuthRegistry {
		methods: typeof methods;
	}
}

@Controller("methods")
class MethodsController {
	@Get("default")
	byDefault(@Auth() auth: AuthContext<"session">) {
		return { method: auth.method, userId: auth.user.id };
	}

	@Get("method")
	method(@Auth() auth: AuthContext<AuthMethodName>) {
		return { method: auth.method };
	}

	@AuthMethods("session")
	@Get("session")
	session(@Auth() auth: AuthContext<"session">) {
		return { method: auth.method, userId: auth.user.id };
	}

	@AuthMethods("bearer")
	@Get("bearer")
	bearer(@Auth() auth: AuthContext<"bearer">) {
		return { method: auth.method, userId: auth.user.id };
	}

	@AuthMethods("anonymous")
	@Get("anonymous")
	anonymous(@Auth() auth: AuthContext<"anonymous">) {
		return { method: auth.method, userId: auth.user.id };
	}

	@AuthMethods("apiKey")
	@Get("api-key")
	apiKey(@Auth() auth: AuthContext<"apiKey">) {
		return { method: auth.method, owner: auth.key.referenceId };
	}

	@AuthMethods("apiKey")
	@Permissions({ project: ["read"] })
	@Get("api-key-read")
	apiKeyRead(@Auth() auth: AuthContext<"apiKey">) {
		return { method: auth.method };
	}

	@AuthMethods("apiKey")
	@Permissions({ project: ["delete"] })
	@Get("api-key-delete")
	apiKeyDelete(@Auth() auth: AuthContext<"apiKey">) {
		return { method: auth.method };
	}

	@AuthMethods("session", "apiKey")
	@OrgPermissions({ task: ["read"] })
	@Get("org-task-read")
	orgTaskRead(@Auth() auth: AuthContext<"session" | "apiKey">) {
		const organizationId =
			auth.method === "apiKey"
				? auth.key.referenceId
				: auth.session.activeOrganizationId;
		return { method: auth.method, organizationId };
	}

	@AuthMethods("session", "apiKey")
	@OrgPermissions({ task: ["create"] })
	@Get("org-task-create")
	orgTaskCreate(@Auth() auth: AuthContext<"session" | "apiKey">) {
		return { method: auth.method };
	}

	@AuthMethods("session", "apiKey")
	@OrgRoles(["owner"])
	@Get("org-owner")
	orgOwner(@Auth() auth: AuthContext<"session" | "apiKey">) {
		return { method: auth.method };
	}

	@AuthMethods("jwt")
	@Get("jwt")
	jwt(@Auth() auth: AuthContext<"jwt">) {
		return { method: auth.method, subject: auth.payload.sub };
	}

	@AuthMethods("internal")
	@Get("internal")
	internal(@Auth() auth: AuthContext<"internal">) {
		return { method: auth.method, service: auth.service };
	}

	@AuthMethods("internal", "session")
	@Get("internal-or-session")
	internalOrSession(@Auth() auth: AuthContext<"internal" | "session">) {
		return { method: auth.method };
	}

	@AuthMethods("session", "apiKey", "internal")
	@Get("any")
	any(@Auth() auth: AuthContext<"session" | "apiKey" | "internal">) {
		if (auth.method === "apiKey") return { owner: auth.key.referenceId };
		if (auth.method === "internal") return { service: auth.service };

		return { userId: auth.user.id };
	}

	@AuthMethods("apiKey", "session")
	@Roles(["admin"])
	@Get("admin")
	admin() {
		return { ok: true };
	}

	@OptionalAuth()
	@Get("optional")
	optional(@Auth() auth: AuthContext<"session"> | null) {
		return { method: auth?.method ?? null };
	}

	@OptionalAuth()
	@Roles(["admin"])
	@Get("optional-admin")
	optionalAdmin() {
		return { ok: true };
	}

	@Public()
	@Get("public")
	public(@Auth() auth: unknown) {
		return { auth: auth ?? null };
	}

	// @ts-expect-error passkey is not an auth method
	@AuthMethods("passkey")
	@Get("unknown")
	unknown() {
		return { ok: true };
	}
}

@Public()
@Controller("public-methods")
class PublicController {
	@Get("open")
	open() {
		return { ok: true };
	}

	@Roles(["admin"])
	@Get("admin")
	admin() {
		return { ok: true };
	}
}

type AuthOptions = Parameters<typeof betterAuth>[0];

function createAuth(advanced?: AuthOptions["advanced"]) {
	return betterAuth({
		baseURL: "http://localhost:3000",
		basePath: "/api/auth",
		emailAndPassword: { enabled: true },
		advanced,
		plugins: [
			bearer(),
			anonymous(),
			admin(),
			jwt(),
			organization({
				ac: orgAc,
				roles: { owner: orgOwnerRole, viewer: orgViewerRole },
			}),
			apiKey([
				{
					configId: "default",
					references: "user",
					permissions: { defaultPermissions: {} },
				},
				{
					configId: "org",
					references: "organization",
					permissions: { defaultPermissions: {} },
				},
			]),
		],
	});
}

async function createApp(
	options?: Omit<AuthModuleOptions, "auth">,
	advanced?: AuthOptions["advanced"],
) {
	const auth = createAuth(advanced);

	@Module({
		imports: [
			AuthModule.forRoot({
				auth,
				methods,
				orgApiKeyConfigIds: ["org"],
				...options,
			}),
		],
		controllers: [MethodsController, PublicController],
	})
	class AppModule {}

	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();
	const app = await createTestApplication(moduleRef);

	return { app, auth };
}

describe("auth methods e2e", () => {
	let app: INestApplication;
	let auth: ReturnType<typeof createAuth>;
	let userId: string;
	let token: string;
	let cookie: string[];

	const get = (path: string) => request(app.getHttpServer()).get(path);

	beforeAll(async () => {
		({ app, auth } = await createApp());

		const signUp = await request(app.getHttpServer())
			.post("/api/auth/sign-up/email")
			.send({
				name: "Method User",
				email: "method-user@example.com",
				password: "password123",
			})
			.expect(200);

		userId = signUp.body.user.id;
		token = signUp.body.token;
		cookie = signUp.get("Set-Cookie") ?? [];
	});

	afterAll(async () => {
		await app.close();
	});

	describe("@Public() on a controller", () => {
		it("should open the handlers without auth decorators", async () => {
			await get("/public-methods/open").expect(200);
		});

		it("should keep a handler's own @Roles()", async () => {
			await get("/public-methods/admin").expect(401);
			await get("/public-methods/admin").set("Cookie", cookie).expect(403);
		});
	});

	describe("default methods", () => {
		it("should accept a session cookie", async () => {
			const response = await get("/methods/default").set("Cookie", cookie);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ method: "session", userId });
		});

		it("should not accept a bearer token by default", async () => {
			await get("/methods/default")
				.set("Authorization", `Bearer ${token}`)
				.expect(401);
		});

		it("should not accept an API key", async () => {
			const { key } = await auth.api.createApiKey({ body: { userId } });

			await get("/methods/default").set("x-api-key", key).expect(401);
		});

		it("should reject a request without credentials", async () => {
			await get("/methods/default").expect(401);
		});
	});

	describe("@AuthMethods() as a whitelist", () => {
		it("should accept only a cookie on a session route", async () => {
			await get("/methods/session").set("Cookie", cookie).expect(200);
			await get("/methods/session")
				.set("Authorization", `Bearer ${token}`)
				.expect(401);
		});

		it("should accept only a bearer token on a bearer route", async () => {
			await get("/methods/bearer")
				.set("Authorization", `Bearer ${token}`)
				.expect(200);
			await get("/methods/bearer").set("Cookie", cookie).expect(401);
		});

		it("should use the first method that matches", async () => {
			const { key } = await auth.api.createApiKey({ body: { userId } });

			const withCookie = await get("/methods/any").set("Cookie", cookie);
			const withKey = await get("/methods/any").set("x-api-key", key);
			const withBoth = await get("/methods/any")
				.set("Cookie", cookie)
				.set("x-api-key", key);

			expect(withCookie.body).toEqual({ userId });
			expect(withKey.body).toEqual({ owner: userId });
			expect(withBoth.body).toEqual({ userId });
		});

		it("should fail loudly for a method that is not installed", async () => {
			await get("/methods/unknown").set("Cookie", cookie).expect(500);
		});
	});

	describe("anonymous plugin", () => {
		let anonymousCookie: string[];

		beforeAll(async () => {
			const signIn = await request(app.getHttpServer())
				.post("/api/auth/sign-in/anonymous")
				.expect(200);

			anonymousCookie = signIn.get("Set-Cookie") ?? [];
		});

		it("should not accept an anonymous user by default", async () => {
			await get("/methods/default").set("Cookie", anonymousCookie).expect(401);
		});

		it("should keep an anonymous user out of a session route", async () => {
			await get("/methods/session").set("Cookie", anonymousCookie).expect(401);
		});

		it("should keep a signed-in user out of an anonymous route", async () => {
			await get("/methods/anonymous")
				.set("Cookie", anonymousCookie)
				.expect(200);
			await get("/methods/anonymous").set("Cookie", cookie).expect(401);
		});
	});

	describe("api-key plugin", () => {
		it("should accept a valid key and reject a session", async () => {
			const { key } = await auth.api.createApiKey({ body: { userId } });

			const response = await get("/methods/api-key").set("x-api-key", key);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ method: "apiKey", owner: userId });
			await get("/methods/api-key").set("Cookie", cookie).expect(401);
		});

		it("should reject an invalid key", async () => {
			await get("/methods/api-key")
				.set("x-api-key", "x".repeat(64))
				.expect(401);
		});

		it("should check @Permissions() against the key's own permissions", async () => {
			const { key } = await auth.api.createApiKey({
				body: { userId, permissions: { project: ["read"] } },
			});

			await get("/methods/api-key-read").set("x-api-key", key).expect(200);
			await get("/methods/api-key-delete").set("x-api-key", key).expect(403);
		});

		it("should deny @Roles() to a key, which has no user role", async () => {
			const { key } = await auth.api.createApiKey({ body: { userId } });

			await get("/methods/admin").set("x-api-key", key).expect(403);
		});

		it("should support organization-owned API keys on org-scoped routes", async () => {
			const org = await auth.api.createOrganization({
				body: { name: "Acme", slug: `acme-${Date.now()}` },
				headers: new Headers({ Authorization: `Bearer ${token}` }),
			});
			if (!org) throw new Error("Expected organization to be created");
			const organizationId = org.id;

			const activeOrgResponse = await request(app.getHttpServer())
				.post("/api/auth/organization/set-active")
				.set("Cookie", cookie)
				.send({ organizationId })
				.expect(200);
			const orgCookie = activeOrgResponse.get("Set-Cookie") ?? cookie;

			const orgKey = await auth.api.createApiKey({
				body: {
					configId: "org",
					organizationId,
					userId,
					permissions: { task: ["read"] },
				},
			});
			const userKey = await auth.api.createApiKey({
				body: {
					userId,
					permissions: { task: ["read"] },
				},
			});

			// @OrgPermissions() accepts both active org sessions and org-owned keys
			const sessionOrg = await get("/methods/org-task-read")
				.set("Cookie", orgCookie)
				.expect(200);
			expect(sessionOrg.body).toEqual({ method: "session", organizationId });

			const keyOrg = await get("/methods/org-task-read")
				.set("x-api-key", orgKey.key)
				.expect(200);
			expect(keyOrg.body).toEqual({ method: "apiKey", organizationId });

			// Org-owned keys lacking the required permission and user-owned keys are denied
			await get("/methods/org-task-create")
				.set("x-api-key", orgKey.key)
				.expect(403);
			await get("/methods/org-task-read")
				.set("x-api-key", userKey.key)
				.expect(403);

			// @OrgRoles([...]) requires a member role, so keys are denied
			await get("/methods/org-owner").set("Cookie", orgCookie).expect(200);
			await get("/methods/org-owner").set("x-api-key", orgKey.key).expect(403);
		});

		it("should not take a user-owned key for an organization's when their ids are equal", async () => {
			const nextIds: Record<string, number> = {};
			const serial = await createApp(undefined, {
				database: {
					generateId: ({ model }) => {
						nextIds[model] = (nextIds[model] ?? 0) + 1;
						return String(nextIds[model]);
					},
				},
			});
			const outsider = await serial.auth.api.signUpEmail({
				body: {
					name: "Outsider",
					email: "outsider@example.com",
					password: "password123",
				},
			});
			const owner = await serial.auth.api.signUpEmail({
				body: {
					name: "Owner",
					email: "owner@example.com",
					password: "password123",
				},
			});
			const org = await serial.auth.api.createOrganization({
				body: { name: "Acme", slug: "acme" },
				headers: new Headers({ Authorization: `Bearer ${owner.token}` }),
			});
			const userKey = await serial.auth.api.createApiKey({
				body: { userId: outsider.user.id, permissions: { task: ["read"] } },
			});
			const orgKey = await serial.auth.api.createApiKey({
				body: {
					configId: "org",
					organizationId: org.id,
					userId: owner.user.id,
					permissions: { task: ["read"] },
				},
			});
			const getSerial = (path: string) =>
				request(serial.app.getHttpServer()).get(path);

			expect(outsider.user.id).toBe(org.id);
			await getSerial("/methods/org-task-read")
				.set("x-api-key", userKey.key)
				.expect(403);
			await getSerial("/methods/org-task-read")
				.set("x-api-key", orgKey.key)
				.expect(200);

			await serial.app.close();
		});

		it("should not take any key for an organization's without orgApiKeyConfigIds", async () => {
			const unconfigured = await createApp({ orgApiKeyConfigIds: undefined });
			const owner = await unconfigured.auth.api.signUpEmail({
				body: {
					name: "Owner",
					email: "owner@example.com",
					password: "password123",
				},
			});
			const org = await unconfigured.auth.api.createOrganization({
				body: { name: "Acme", slug: "acme" },
				headers: new Headers({ Authorization: `Bearer ${owner.token}` }),
			});
			const orgKey = await unconfigured.auth.api.createApiKey({
				body: {
					configId: "org",
					organizationId: org.id,
					userId: owner.user.id,
					permissions: { task: ["read"] },
				},
			});

			await request(unconfigured.app.getHttpServer())
				.get("/methods/org-task-read")
				.set("x-api-key", orgKey.key)
				.expect(403);

			await unconfigured.app.close();
		});

		it("should read the key from a custom header", async () => {
			const custom = await createApp({ apiKeyHeader: "x-acme-key" });
			const signUp = await custom.auth.api.signUpEmail({
				body: {
					name: "Key User",
					email: "key-user@example.com",
					password: "password123",
				},
			});
			const { key } = await custom.auth.api.createApiKey({
				body: { userId: signUp.user.id },
			});
			const server = custom.app.getHttpServer();

			await request(server)
				.get("/methods/api-key")
				.set("x-acme-key", key)
				.expect(200);
			await request(server)
				.get("/methods/api-key")
				.set("x-api-key", key)
				.expect(401);
			await custom.app.close();
		});
	});

	describe("jwt plugin", () => {
		it("should accept a JWT and reject a session token", async () => {
			const jwtResponse = await request(app.getHttpServer())
				.get("/api/auth/token")
				.set("Cookie", cookie)
				.expect(200);

			const response = await get("/methods/jwt").set(
				"Authorization",
				`Bearer ${jwtResponse.body.token}`,
			);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ method: "jwt", subject: userId });
			await get("/methods/jwt")
				.set("Authorization", `Bearer ${token}`)
				.expect(401);
		});
	});

	describe("custom methods", () => {
		it("should authenticate with a method from the module options", async () => {
			const response = await get("/methods/internal").set(
				"x-internal-token",
				"internal-secret",
			);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ method: "internal", service: "billing" });
		});

		it("should reject a request the method does not recognize", async () => {
			await get("/methods/internal")
				.set("x-internal-token", "wrong")
				.expect(401);
			await get("/methods/internal").set("Cookie", cookie).expect(401);
		});
		it("should let a custom method reject with a 403 and stop trying later methods", async () => {
			await get("/methods/internal-or-session")
				.set("x-internal-token", "revoked")
				.set("Cookie", cookie)
				.expect(403);
		});
	});

	describe("defaultMethods", () => {
		it("should replace the methods routes accept by default", async () => {
			const custom = await createApp({ defaultMethods: ["internal"] });
			const server = custom.app.getHttpServer();

			const response = await request(server)
				.get("/methods/method")
				.set("x-internal-token", "internal-secret");

			expect(response.body).toEqual({ method: "internal" });
			await request(server)
				.get("/methods/method")
				.set("Authorization", `Bearer ${token}`)
				.expect(401);
			await custom.app.close();
		});
	});

	describe("contexts the guard does not authenticate", () => {
		it("should let a microservice handler through", async () => {
			const guard = app.get(AuthGuard);
			const context = { getType: () => "rpc" } as ExecutionContext;

			await expect(guard.canActivate(context)).resolves.toBe(true);
		});
	});

	describe("AuthService", () => {
		it("should read the session from Node request headers", async () => {
			const authService = app.get(AuthService);

			const session = await authService.getSession({
				cookie: cookie.join("; "),
			});
			const none = await authService.getSession({});

			expect(session?.user.id).toBe(userId);
			expect(none).toBeNull();
		});
	});

	describe("@Public() and @OptionalAuth()", () => {
		it("should not call Better Auth on a public route", async () => {
			const getSession = vi.spyOn(auth.api, "getSession");

			const response = await get("/methods/public").set("Cookie", cookie);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ auth: null });
			expect(getSession).not.toHaveBeenCalled();
			getSession.mockRestore();
		});

		it("should serve a public route while Better Auth is failing", async () => {
			const getSession = vi
				.spyOn(auth.api, "getSession")
				.mockRejectedValue(new Error("database is down"));

			await get("/methods/public").set("Cookie", cookie).expect(200);
			getSession.mockRestore();
		});

		it("should authenticate an optional route when it can", async () => {
			const signedIn = await get("/methods/optional").set("Cookie", cookie);
			const signedOut = await get("/methods/optional");

			expect(signedIn.body).toEqual({ method: "session" });
			expect(signedOut.body).toEqual({ method: null });
		});

		it("should require a session on an optional route that declares roles", async () => {
			await get("/methods/optional-admin").expect(401);
			await get("/methods/optional-admin").set("Cookie", cookie).expect(403);
		});
	});
});
