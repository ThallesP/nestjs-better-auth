import { faker } from "@faker-js/faker";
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

describe("session cookie refresh e2e", () => {
	let testSetup: TestAppSetup;

	beforeAll(async () => {
		testSetup = await createTestApp(undefined, false, {
			authOptions: {
				session: {
					// every read of the session from the database renews it
					updateAge: 0,
					cookieCache: { enabled: true, maxAge: 60 },
				},
			},
		});
	});

	afterAll(async () => {
		await testSetup.app.close();
	});

	// A browser whose `session_data` cookie expired sends the `session_token` cookie only
	async function signUpWithExpiredCache(): Promise<string> {
		const response = await request(testSetup.app.getHttpServer())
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

	it("should send the renewed cookies on an HTTP request", async () => {
		const token = await signUpWithExpiredCache();

		const response = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", token)
			.expect(200);

		const cookies = getSetCookies(response);
		expect(findCookie(cookies, "session_data")).toBeDefined();
		expect(findCookie(cookies, "session_token")).toBeDefined();
	});

	it("should answer the next request from the renewed cache cookie", async () => {
		const token = await signUpWithExpiredCache();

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
		const token = await signUpWithExpiredCache();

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
