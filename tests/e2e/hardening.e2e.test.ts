import "reflect-metadata";
import request from "supertest";
import { faker } from "@faker-js/faker";
import {
	Body,
	Controller,
	Get,
	type INestApplication,
	Injectable,
	Module,
	Post,
	type Type,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";
import { bearer } from "better-auth/plugins/bearer";
import { organization } from "better-auth/plugins/organization";
import {
	AfterHook,
	AllowAnonymous,
	type AuthHookContext,
	AuthModule,
	BeforeCreate,
	BeforeHook,
	DatabaseHook,
	Hook,
	OptionalAuth,
	RequireActiveOrg,
	Roles,
} from "../../src/index.ts";
import { createTestNestApplication } from "../shared/test-utils.ts";

async function createApp(
	options: BetterAuthOptions,
	controllers: Type[] = [],
	providers: Type[] = [],
) {
	const auth = betterAuth({
		basePath: "/api/auth",
		emailAndPassword: { enabled: true },
		...options,
	});

	@Module({
		imports: [AuthModule.forRoot({ auth })],
		controllers,
		providers,
	})
	class AppModule {}

	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();
	const app = await createTestNestApplication(moduleRef);

	return { app, auth };
}

function signUp(app: INestApplication, name = "Chosen") {
	return request(app.getHttpServer())
		.post("/api/auth/sign-up/email")
		.set("Content-Type", "application/json")
		.send({
			name,
			email: faker.internet.email(),
			password: faker.internet.password({ length: 10 }),
		});
}

describe("anonymous access next to authorization decorators", () => {
	@OptionalAuth()
	@Controller("optional")
	class OptionalController {
		@Get("feed")
		feed() {
			return { ok: true };
		}

		@Roles(["admin"])
		@Get("admin")
		admin() {
			return { ok: true };
		}
	}

	@AllowAnonymous()
	@Controller("anonymous")
	class AnonymousController {
		@Get("feed")
		feed() {
			return { ok: true };
		}

		@Roles(["admin"])
		@Get("admin")
		admin() {
			return { ok: true };
		}
	}

	@Roles(["admin"])
	@Controller("admin")
	class AdminController {
		@AllowAnonymous()
		@Get("health")
		health() {
			return { ok: true };
		}
	}

	let app: INestApplication;
	let token: string;

	beforeAll(async () => {
		({ app } = await createApp({ plugins: [bearer(), admin()] }, [
			OptionalController,
			AnonymousController,
			AdminController,
		]));
		token = (await signUp(app).expect(200)).body.token;
	});

	afterAll(async () => {
		await app.close();
	});

	const get = (path: string) => request(app.getHttpServer()).get(path);

	it("should keep @OptionalAuth() and @AllowAnonymous() routes open", async () => {
		await get("/optional/feed").expect(200);
		await get("/anonymous/feed").expect(200);
		await get("/admin/health").expect(200);
	});

	it("should not let an anonymous caller past @Roles() on an @OptionalAuth() controller", async () => {
		await get("/optional/admin").expect(401);
		await get("/optional/admin")
			.set("Authorization", `Bearer ${token}`)
			.expect(403);
	});

	it("should not let a handler's @Roles() be skipped by @AllowAnonymous() on its controller", async () => {
		await get("/anonymous/admin").expect(401);
		await get("/anonymous/admin")
			.set("Authorization", `Bearer ${token}`)
			.expect(403);
	});
});

describe("@RequireActiveOrg() membership", () => {
	@Controller("org")
	class OrgController {
		@RequireActiveOrg()
		@Get("data")
		data() {
			return { ok: true };
		}
	}

	it("should deny a member removed from the active organization", async () => {
		const { app, auth } = await createApp(
			{ plugins: [bearer(), admin(), organization()] },
			[OrgController],
		);
		const owner = (await signUp(app).expect(200)).body;
		const member = (await signUp(app).expect(200)).body;
		const ownerHeaders = new Headers({
			Authorization: `Bearer ${owner.token}`,
		});
		const memberHeaders = new Headers({
			Authorization: `Bearer ${member.token}`,
		});
		// biome-ignore lint/suspicious/noExplicitAny: the organization API is not on the base auth type
		const api = auth.api as any;
		const org = await api.createOrganization({
			headers: ownerHeaders,
			body: { name: "Acme", slug: `acme-${Date.now()}` },
		});
		await api.addMember({
			body: { userId: member.user.id, organizationId: org.id, role: "member" },
		});
		await api.setActiveOrganization({
			headers: memberHeaders,
			body: { organizationId: org.id },
		});
		const getData = () =>
			request(app.getHttpServer())
				.get("/org/data")
				.set("Authorization", `Bearer ${member.token}`);

		await getData().expect(200);

		await api.removeMember({
			headers: ownerHeaders,
			body: { memberIdOrEmail: member.user.email, organizationId: org.id },
		});

		await getData().expect(403);
		await app.close();
	});
});

describe("hooks chained on configured hooks", () => {
	@Injectable()
	class Calls {
		before = 0;
		after = 0;
	}

	@Hook()
	@Injectable()
	class SignUpHooks {
		constructor(private readonly calls: Calls) {}

		@BeforeHook("/sign-up/email")
		async before(ctx: AuthHookContext) {
			this.calls.before += 1;
			if (ctx.body.name !== "Renamed by Nest") return;

			return { context: { body: { ...ctx.body, name: "Nest" } } };
		}

		@AfterHook("/sign-up/email")
		async after(_ctx: AuthHookContext) {
			this.calls.after += 1;
		}
	}

	const createHooksApp = async (hooks: BetterAuthOptions["hooks"]) => {
		const { app } = await createApp({ hooks }, [], [Calls, SignUpHooks]);

		return app;
	};

	it("should keep the context a configured before hook returns", async () => {
		const app = await createHooksApp({
			before: createAuthMiddleware(async (ctx) => ({
				context: { body: { ...ctx.body, name: "Configured" } },
			})),
		});

		const response = await signUp(app).expect(200);

		expect(response.body.user.name).toBe("Configured");
		expect(app.get(Calls).before).toBe(1);
		await app.close();
	});

	it("should apply the context a @BeforeHook returns", async () => {
		const app = await createHooksApp({});

		const response = await signUp(app, "Renamed by Nest").expect(200);

		expect(response.body.user.name).toBe("Nest");
		await app.close();
	});

	it("should merge the contexts of a configured hook and a @BeforeHook", async () => {
		const app = await createHooksApp({
			before: createAuthMiddleware(async (ctx) => ({
				context: {
					body: { ...ctx.body, name: "Renamed by Nest", image: "configured" },
				},
			})),
		});

		const response = await signUp(app).expect(200);

		expect(response.body.user).toMatchObject({
			name: "Nest",
			image: "configured",
		});
		await app.close();
	});

	it("should stop at the response a configured before hook returns", async () => {
		const { app, auth } = await createApp(
			{
				hooks: {
					before: createAuthMiddleware(async (ctx) =>
						ctx.json({ blocked: true }, { status: 403 }),
					),
				},
			},
			[],
			[Calls, SignUpHooks],
		);

		const response = await auth.handler(
			new Request("http://localhost:3000/api/auth/sign-up/email", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: "Chosen",
					email: faker.internet.email(),
					password: faker.internet.password({ length: 10 }),
				}),
			}),
		);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ blocked: true });
		expect(app.get(Calls).before).toBe(0);
		await app.close();
	});

	it("should keep the cookies a configured after hook sets", async () => {
		const app = await createHooksApp({
			after: createAuthMiddleware(async (ctx) => {
				ctx.setCookie("configured-after", "after");
			}),
		});

		const response = await signUp(app).expect(200);
		const cookies = response.get("Set-Cookie") ?? [];

		expect(
			cookies.some((cookie) => cookie.startsWith("configured-after=")),
		).toBe(true);
		expect(cookies.some((cookie) => cookie.includes("session_token"))).toBe(
			true,
		);
		await app.close();
	});

	it("should keep the response a configured after hook returns", async () => {
		const app = await createHooksApp({
			after: createAuthMiddleware(async (ctx) => {
				if (ctx.path !== "/sign-up/email") return;

				return ctx.json({ replaced: true });
			}),
		});

		const response = await signUp(app).expect(200);

		expect(response.body).toEqual({ replaced: true });
		expect(app.get(Calls).after).toBe(1);
		await app.close();
	});
});

describe("database hooks chained on configured hooks", () => {
	@DatabaseHook()
	@Injectable()
	class UserHook {
		@BeforeCreate("user")
		async beforeCreate(user: { name: string }) {
			if (user.name !== "Renamed by Nest") return;

			return { data: { name: "Nest" } };
		}
	}

	it("should keep blocking when a configured before hook returns false", async () => {
		const { app } = await createApp(
			{ databaseHooks: { user: { create: { before: async () => false } } } },
			[],
			[UserHook],
		);

		await signUp(app).expect(400);
		await app.close();
	});

	it("should merge the data of a configured hook and a @BeforeCreate", async () => {
		const { app } = await createApp(
			{
				databaseHooks: {
					user: {
						create: {
							before: async (user) => ({
								data: { ...user, name: "Renamed by Nest", image: "configured" },
							}),
						},
					},
				},
			},
			[],
			[UserHook],
		);

		const response = await signUp(app).expect(200);

		expect(response.body.user).toMatchObject({
			name: "Nest",
			image: "configured",
		});
		await app.close();
	});
});

describe.runIf(process.env.TEST_HTTP_ADAPTER === "fastify")(
	"fastify JSON bodies",
	() => {
		@AllowAnonymous()
		@Controller("echo")
		class EchoController {
			@Post()
			echo(@Body() body: Record<string, unknown>) {
				return { keys: Object.keys(body) };
			}
		}

		it("should reject prototype poisoning like Fastify's own parser", async () => {
			const { app } = await createApp({}, [EchoController]);
			const post = (body: string) =>
				request(app.getHttpServer())
					.post("/echo")
					.set("Content-Type", "application/json")
					.send(body);

			await post('{"__proto__":{"isAdmin":true}}').expect(400);
			await post('{"constructor":{"prototype":{"isAdmin":true}}}').expect(400);
			const safe = await post('{"name":"ok"}').expect(201);

			expect(safe.body).toEqual({ keys: ["name"] });
			await app.close();
		});
	},
);
