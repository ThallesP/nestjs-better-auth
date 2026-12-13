import request from "supertest";
import { createTestApp, type TestAppSetup } from "../shared/test-utils.ts";

const ORIGIN = "http://localhost:3000";

describe("cors e2e", () => {
	let testSetup: TestAppSetup | undefined;

	afterEach(async () => {
		if (!testSetup) return;

		await testSetup.app.close();
		testSetup = undefined;
	});

	it("should leave Better Auth routes without CORS headers when the app enables none", async () => {
		testSetup = await createTestApp(undefined, false, {
			authOptions: { trustedOrigins: [ORIGIN] },
		});

		const response = await request(testSetup.app.getHttpServer())
			.get("/api/auth/ok")
			.set("Origin", ORIGIN);

		expect(response.status).toBe(200);
		expect(response.headers["access-control-allow-origin"]).toBeUndefined();
	});

	it("should apply the application's CORS to Better Auth routes", async () => {
		testSetup = await createTestApp(undefined, false, {
			nest: { cors: { origin: [ORIGIN], credentials: true } },
		});

		const httpServer = testSetup.app.getHttpServer();

		const preflight = await request(httpServer)
			.options("/api/auth/sign-in/email")
			.set("Origin", ORIGIN)
			.set("Access-Control-Request-Method", "POST")
			.set("Access-Control-Request-Headers", "content-type");

		expect(preflight.status).toBe(204);
		expect(preflight.headers["access-control-allow-origin"]).toBe(ORIGIN);
		expect(preflight.headers["access-control-allow-credentials"]).toBe("true");

		const signUp = await request(httpServer)
			.post("/api/auth/sign-up/email")
			.set("Origin", ORIGIN)
			.send({
				name: "Cors User",
				email: "cors-user@example.com",
				password: "password123",
			});

		expect(signUp.status).toBe(200);
		expect(signUp.headers["access-control-allow-origin"]).toBe(ORIGIN);
		expect(signUp.headers["access-control-allow-credentials"]).toBe("true");
		expect(signUp.headers["set-cookie"]).toBeDefined();
	});

	it("should apply the application's CORS to its own routes", async () => {
		testSetup = await createTestApp(undefined, false, {
			nest: { cors: { origin: [ORIGIN], credentials: true } },
		});

		const response = await request(testSetup.app.getHttpServer())
			.get("/test/public")
			.set("Origin", ORIGIN);

		expect(response.status).toBe(200);
		expect(response.headers["access-control-allow-origin"]).toBe(ORIGIN);
	});
});
