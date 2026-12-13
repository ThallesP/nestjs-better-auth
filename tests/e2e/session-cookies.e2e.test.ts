import request from "supertest";
import { createTestApp, type TestAppSetup } from "../shared/test-utils.ts";

describe("session cookies e2e", () => {
	let testSetup: TestAppSetup;
	let sessionToken: string;

	beforeAll(async () => {
		testSetup = await createTestApp(undefined, false, {
			authOptions: {
				session: { cookieCache: { enabled: true, maxAge: 60 } },
			},
		});

		const signUp = await request(testSetup.app.getHttpServer())
			.post("/api/auth/sign-up/email")
			.send({
				name: "Cookie User",
				email: "cookie-user@example.com",
				password: "password123",
			})
			.expect(200);

		const cookies = signUp.get("Set-Cookie") ?? [];
		sessionToken = cookies
			.filter((cookie) => cookie.includes("session_token"))
			.map((cookie) => cookie.split(";")[0])
			.join("; ");
	});

	afterAll(async () => {
		await testSetup.app.close();
	});

	it("should send the cookies Better Auth sets while reading the session", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.get("/test/protected")
			.set("Cookie", sessionToken)
			.expect(200);

		const cookies = response.get("Set-Cookie") ?? [];

		expect(cookies.some((cookie) => cookie.includes("session_data"))).toBe(
			true,
		);
	});

	it("should send them on a GraphQL response too", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Cookie", sessionToken)
			.send({ query: "{ protectedUserId { userId } }" })
			.expect(200);

		const cookies = response.get("Set-Cookie") ?? [];

		expect(response.body.data.protectedUserId.userId).toBeDefined();
		expect(cookies.some((cookie) => cookie.includes("session_data"))).toBe(
			true,
		);
	});

	it("should not set cookies on a public route", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.get("/test/public-route")
			.set("Cookie", sessionToken)
			.expect(200);

		expect(response.get("Set-Cookie")).toBeUndefined();
	});
});
