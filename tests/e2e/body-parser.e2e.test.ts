import request from "supertest";
import { createTestApp, type TestAppSetup } from "../shared/test-utils.ts";

const user = {
	name: "Body User",
	email: "body-user@example.com",
	password: "password123",
};

describe.each([
	{ name: "Nest's default body parser", nest: {} },
	{ name: "Nest's rawBody option", nest: { rawBody: true } },
])("body parsing with $name", ({ nest }) => {
	let testSetup: TestAppSetup;

	beforeAll(async () => {
		testSetup = await createTestApp(undefined, false, { nest });
	});

	afterAll(async () => {
		await testSetup.app.close();
	});

	it("should serve Better Auth JSON routes", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/api/auth/sign-up/email")
			.send(user);

		expect(response.status).toBe(200);
		expect(response.body.user.email).toBe(user.email);
	});

	it("should serve Better Auth form routes", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/api/auth/sign-in/email")
			.type("form")
			.send({ email: user.email, password: user.password });

		expect(response.status).toBe(200);
		expect(response.body.user.email).toBe(user.email);
		expect(response.headers["set-cookie"]).toBeDefined();
	});

	it("should keep parsing JSON bodies on application routes", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/test/json-body")
			.send({ hello: "world" });

		expect(response.status).toBe(201);
		expect(response.body).toEqual({ hasBody: true, body: { hello: "world" } });
	});

	it("should keep parsing form bodies on application routes", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/test/form-body")
			.type("form")
			.send({ hello: "world" });

		expect(response.status).toBe(201);
		expect(response.body).toEqual({ hasBody: true, body: { hello: "world" } });
	});

	it("should follow Nest's rawBody option on application routes", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/test/raw-body")
			.send({ hello: "world" });

		expect(response.status).toBe(201);
		expect(response.body.hasRawBody).toBe(nest.rawBody === true);
	});
});
