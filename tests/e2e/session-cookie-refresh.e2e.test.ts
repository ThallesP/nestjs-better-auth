import { faker } from "@faker-js/faker";
import type { INestApplication } from "@nestjs/common";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import type { NextFunction, Request, Response } from "express";
import request from "supertest";
import { createTestApp, type TestAppSetup } from "../shared/test-utils.ts";

function getSetCookies(response: request.Response): string[] {
	return [response.headers["set-cookie"] ?? []].flat();
}

function findCookie(cookies: string[], name: string): string | undefined {
	return cookies
		.find((cookie) => cookie.startsWith(`better-auth.${name}=`))
		?.split(";")[0];
}

const authOptions = {
	session: {
		// every read of the session from the database renews it
		updateAge: 0,
		cookieCache: { enabled: true, maxAge: 60 },
	},
};

// A browser whose `session_data` cookie expired sends the `session_token` cookie only
async function signUpWithExpiredCache(app: INestApplication): Promise<string> {
	const response = await request(app.getHttpServer())
		.post("/api/auth/sign-up/email")
		.set("Content-Type", "application/json")
		.send({
			name: faker.person.fullName(),
			email: faker.internet.email(),
			password: faker.internet.password({ length: 10 }),
		})
		.expect(200);

	const token = findCookie(getSetCookies(response), "session_token");
	expect(token).toBeDefined();

	return token as string;
}

describe("session cookie refresh e2e", () => {
	let testSetup: TestAppSetup;

	beforeAll(async () => {
		testSetup = await createTestApp(undefined, false, { authOptions });
	});

	afterAll(async () => {
		await testSetup.app.close();
	});

	it("should send the renewed cookies on an HTTP request", async () => {
		const token = await signUpWithExpiredCache(testSetup.app);

		const response = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", token)
			.expect(200);

		const cookies = getSetCookies(response);
		expect(findCookie(cookies, "session_data")).toBeDefined();
		expect(findCookie(cookies, "session_token")).toBeDefined();
	});

	it("should answer the next request from the renewed cache cookie", async () => {
		const token = await signUpWithExpiredCache(testSetup.app);

		const first = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", token)
			.expect(200);
		const cache = findCookie(getSetCookies(first), "session_data");
		expect(cache).toBeDefined();

		const second = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", `${token}; ${cache}`)
			.expect(200);

		expect(getSetCookies(second)).toEqual([]);
	});

	it("should send the renewed cookies on a GraphQL request", async () => {
		const token = await signUpWithExpiredCache(testSetup.app);

		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Content-Type", "application/json")
			.set("Cookie", token)
			.send({ query: "{ protectedUserId { userId } }" })
			.expect(200);

		expect(response.body?.errors).toBeUndefined();
		expect(findCookie(getSetCookies(response), "session_data")).toBeDefined();
	});

	it("should not set cookies when the request has no session", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.expect(401);

		expect(getSetCookies(response)).toEqual([]);
	});
});

describe("session cookie refresh with cookies already set e2e", () => {
	let testSetup: TestAppSetup;

	beforeAll(async () => {
		testSetup = await createTestApp(undefined, false, {
			authOptions,
			// Both run before the guard. A middleware writes to the Node response, and Fastify keeps the
			// cookies of its reply in another place
			configureAdapter: (adapter) => {
				if (adapter instanceof FastifyAdapter) {
					adapter.getInstance().addHook("onRequest", async (req, reply) => {
						reply.raw.setHeader("set-cookie", "raw=1; Path=/");
						if (req.headers["x-reply-cookie"]) {
							reply.header("set-cookie", "reply=1; Path=/");
						}
					});
					return;
				}

				adapter.use((req: Request, res: Response, next: NextFunction) => {
					res.setHeader("set-cookie", "raw=1; Path=/");
					if (req.headers["x-reply-cookie"]) {
						res.append("set-cookie", "reply=1; Path=/");
					}
					next();
				});
			},
		});
	});

	afterAll(async () => {
		await testSetup.app.close();
	});

	it("should keep a cookie set on the Node response", async () => {
		const token = await signUpWithExpiredCache(testSetup.app);

		const response = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", token)
			.expect(200);

		const cookies = getSetCookies(response);
		expect(cookies.filter((cookie) => cookie.startsWith("raw="))).toHaveLength(
			1,
		);
		expect(findCookie(cookies, "session_data")).toBeDefined();
	});

	it("should keep the cookies of both the Node response and the reply", async () => {
		const token = await signUpWithExpiredCache(testSetup.app);

		const response = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", token)
			.set("x-reply-cookie", "1")
			.expect(200);

		const cookies = getSetCookies(response);
		expect(cookies.filter((cookie) => cookie.startsWith("raw="))).toHaveLength(
			1,
		);
		expect(
			cookies.filter((cookie) => cookie.startsWith("reply=")),
		).toHaveLength(1);
		expect(findCookie(cookies, "session_data")).toBeDefined();
	});

	// The guard runs once for each field of the query
	it("should keep a cookie set on the Node response once on a GraphQL query with two fields", async () => {
		const token = await signUpWithExpiredCache(testSetup.app);

		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Content-Type", "application/json")
			.set("Cookie", token)
			.send({
				query:
					"{ first: protectedUserId { userId } second: protectedUserId { userId } }",
			})
			.expect(200);

		expect(response.body?.errors).toBeUndefined();
		const cookies = getSetCookies(response);
		expect(cookies.filter((cookie) => cookie.startsWith("raw="))).toHaveLength(
			1,
		);
		expect(findCookie(cookies, "session_data")).toBeDefined();
	});
});
