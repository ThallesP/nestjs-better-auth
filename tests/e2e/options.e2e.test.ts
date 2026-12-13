import { createTestApp, type TestAppSetup } from "../shared/test-utils.ts";
import { faker } from "@faker-js/faker";
import { InternalServerErrorException } from "@nestjs/common";
import { MESSAGES } from "@nestjs/core/constants.js";
import request from "supertest";

describe("options e2e", () => {
	let testSetup: TestAppSetup | undefined;

	afterEach(async () => {
		if (!testSetup) return;

		await testSetup.app.close();
		testSetup = undefined;
	});

	it("should not find any auth routes if disableHandler is set", async () => {
		testSetup = await createTestApp({ disableHandler: true });

		const httpServer = testSetup.app.getHttpServer();

		const signUpResponse = await request(httpServer)
			.post("/api/auth/sign-up/email")
			.send({
				name: faker.person.fullName(),
				email: faker.internet.email(),
				password: faker.internet.password({ length: 10 }),
			});

		expect(signUpResponse.status).toBe(404);
	});

	it("should gracefully handling a middleware throwing an uncaught error", async () => {
		const error = new Error("uncaught");
		const internalError = new InternalServerErrorException(error);

		testSetup = await createTestApp({
			middleware: () => {
				throw error;
			},
		});

		const httpServer = testSetup.app.getHttpServer();
		const response = await request(httpServer).get("/api/auth/ok");

		expect(response.status).toBe(internalError.getStatus());
		expect(response.body).toEqual({
			statusCode: internalError.getStatus(),
			message: MESSAGES.UNKNOWN_EXCEPTION_MESSAGE,
		});
	});

	it("should run the middleware around the Better Auth handler", async () => {
		const seen: string[] = [];

		testSetup = await createTestApp({
			middleware: (req, _res, next) => {
				seen.push(req.url);
				next();
			},
		});

		const httpServer = testSetup.app.getHttpServer();
		const authResponse = await request(httpServer).get("/api/auth/ok");
		await request(httpServer).get("/test/public");

		expect(authResponse.status).toBe(200);
		expect(authResponse.body).toEqual({ ok: true });
		expect(seen).toEqual(["/api/auth/ok"]);
	});
});
