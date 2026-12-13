import "reflect-metadata";
import request from "supertest";
import { faker } from "@faker-js/faker";
import { Module, Injectable, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { bearer } from "better-auth/plugins/bearer";
import {
	AuthModule,
	Hook,
	BeforeHook,
	AfterHook,
	type AuthHookContext,
} from "../../src/index.ts";
import { createTestNestApplication } from "../shared/test-utils.ts";

@Injectable()
class HookTrackerService {
	beforeCalls = 0;
	afterCalls = 0;

	markBefore() {
		this.beforeCalls += 1;
	}

	markAfter() {
		this.afterCalls += 1;
	}
}

@Hook()
@Injectable()
class SignUpBeforeHook {
	constructor(private readonly tracker: HookTrackerService) {}

	@BeforeHook("/sign-up/email")
	async handle(_ctx: AuthHookContext) {
		this.tracker.markBefore();
	}
}

@Hook()
@Injectable()
class SignUpAfterHook {
	constructor(private readonly tracker: HookTrackerService) {}

	@AfterHook("/sign-up/email")
	async handle(_ctx: AuthHookContext) {
		this.tracker.markAfter();
	}
}

describe("hooks e2e", () => {
	let app: INestApplication;

	beforeAll(async () => {
		const auth = betterAuth({
			basePath: "/api/auth",
			emailAndPassword: { enabled: true },
			plugins: [bearer()],
			// ensure hooks object exists so module can extend it
			hooks: {},
		});

		@Module({
			imports: [AuthModule.forRoot({ auth })],
			providers: [HookTrackerService, SignUpBeforeHook, SignUpAfterHook],
		})
		class AppModule {}

		const moduleRef = await Test.createTestingModule({
			imports: [AppModule],
		}).compile();

		app = await createTestNestApplication(moduleRef);
	});

	afterAll(async () => {
		await app.close();
	});

	it("should call @BeforeHook on matching route", async () => {
		const email = faker.internet.email();
		const password = faker.internet.password({ length: 10 });
		const name = faker.person.fullName();

		const tracker = app.get(HookTrackerService);
		expect(tracker.beforeCalls).toBe(0);

		await request(app.getHttpServer())
			.post("/api/auth/sign-up/email")
			.set("Content-Type", "application/json")
			.send({ name, email, password })
			.expect(200);

		expect(tracker.beforeCalls).toBe(1);
	});

	it("should call @AfterHook on matching route", async () => {
		const email = faker.internet.email();
		const password = faker.internet.password({ length: 10 });
		const name = faker.person.fullName();

		const tracker = app.get(HookTrackerService);
		const before = tracker.afterCalls;

		await request(app.getHttpServer())
			.post("/api/auth/sign-up/email")
			.set("Content-Type", "application/json")
			.send({ name, email, password })
			.expect(200);

		expect(tracker.afterCalls).toBe(before + 1);
	});
});

describe("hooks chained on configured hooks", () => {
	@Hook()
	@Injectable()
	class SignUpHooks {
		constructor(private readonly tracker: HookTrackerService) {}

		@BeforeHook("/sign-up/email")
		async before(ctx: AuthHookContext) {
			this.tracker.markBefore();
			if (ctx.body.name !== "Renamed by Nest") return;

			return { context: { body: { ...ctx.body, name: "Nest" } } };
		}

		@AfterHook("/sign-up/email")
		async after(_ctx: AuthHookContext) {
			this.tracker.markAfter();
		}
	}

	async function createApp(hooks: NonNullable<BetterAuthOptions["hooks"]>) {
		const auth = betterAuth({
			basePath: "/api/auth",
			emailAndPassword: { enabled: true },
			plugins: [bearer()],
			hooks,
		});

		@Module({
			imports: [AuthModule.forRoot({ auth })],
			providers: [HookTrackerService, SignUpHooks],
		})
		class AppModule {}

		const moduleRef = await Test.createTestingModule({
			imports: [AppModule],
		}).compile();

		return createTestNestApplication(moduleRef);
	}

	const signUp = (app: INestApplication, name: string) =>
		request(app.getHttpServer())
			.post("/api/auth/sign-up/email")
			.set("Content-Type", "application/json")
			.send({
				name,
				email: faker.internet.email(),
				password: faker.internet.password({ length: 10 }),
			});

	it("should keep the context a configured before hook returns", async () => {
		const app = await createApp({
			before: createAuthMiddleware(async (ctx) => ({
				context: { body: { ...ctx.body, name: "Configured" } },
			})),
		});

		const response = await signUp(app, "Chosen").expect(200);

		expect(response.body.user.name).toBe("Configured");
		expect(app.get(HookTrackerService).beforeCalls).toBe(1);
		await app.close();
	});

	it("should apply the context a @BeforeHook returns", async () => {
		const app = await createApp({});

		const response = await signUp(app, "Renamed by Nest").expect(200);

		expect(response.body.user.name).toBe("Nest");
		await app.close();
	});

	it("should merge the contexts of a configured hook and a @BeforeHook", async () => {
		const app = await createApp({
			before: createAuthMiddleware(async (ctx) => ({
				context: {
					body: { ...ctx.body, name: "Renamed by Nest", image: "configured" },
				},
			})),
		});

		const response = await signUp(app, "Chosen").expect(200);

		expect(response.body.user).toMatchObject({
			name: "Nest",
			image: "configured",
		});
		await app.close();
	});

	it("should stop at the response a configured before hook returns", async () => {
		const app = await createApp({
			before: createAuthMiddleware(async (ctx) =>
				ctx.json({ blocked: true }, { status: 403 }),
			),
		});

		const response = await signUp(app, "Chosen");

		expect(response.status).toBe(403);
		expect(response.body).toEqual({ blocked: true });
		expect(app.get(HookTrackerService).beforeCalls).toBe(0);
		await app.close();
	});

	it("should keep the headers and cookies a configured hook sets", async () => {
		const app = await createApp({
			before: createAuthMiddleware(async (ctx) => {
				ctx.setHeader("x-configured", "before");
				ctx.setCookie("configured", "before");
			}),
			after: createAuthMiddleware(async (ctx) => {
				ctx.setCookie("configured-after", "after");
			}),
		});

		const response = await signUp(app, "Chosen").expect(200);
		const cookies = response.get("Set-Cookie") ?? [];

		expect(response.headers["x-configured"]).toBe("before");
		expect(cookies.some((cookie) => cookie.startsWith("configured="))).toBe(
			true,
		);
		expect(
			cookies.some((cookie) => cookie.startsWith("configured-after=")),
		).toBe(true);
		expect(cookies.some((cookie) => cookie.includes("session_token"))).toBe(
			true,
		);
		await app.close();
	});

	it("should keep the response a configured after hook returns", async () => {
		const app = await createApp({
			after: createAuthMiddleware(async (ctx) => {
				if (ctx.path !== "/sign-up/email") return;

				return ctx.json({ replaced: true });
			}),
		});

		const response = await signUp(app, "Chosen").expect(200);

		expect(response.body).toEqual({ replaced: true });
		expect(app.get(HookTrackerService).afterCalls).toBe(1);
		await app.close();
	});
});

describe("hooks configuration validation", () => {
	it("should throw if hook providers exist without hooks configured", async () => {
		const auth = betterAuth({
			basePath: "/api/auth",
			emailAndPassword: { enabled: true },
			plugins: [bearer()],
			// intentionally DO NOT set hooks: {}
		});

		@Module({
			imports: [AuthModule.forRoot({ auth })],
			providers: [HookTrackerService, SignUpBeforeHook],
		})
		class AppModule {}

		const moduleRef = await Test.createTestingModule({
			imports: [AppModule],
		}).compile();

		const app = await createTestNestApplication(moduleRef, {
			initialize: false,
		});

		await expect(app.init()).rejects.toThrow(
			/@Hook providers.*hooks.*not configured/i,
		);
	});
});
