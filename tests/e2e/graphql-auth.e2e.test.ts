import request from "supertest";
import { faker } from "@faker-js/faker";
import { createTestApp, type TestAppSetup } from "../shared/test-utils.ts";

describe("graphql auth e2e", () => {
	let testSetup: TestAppSetup;

	beforeAll(async () => {
		testSetup = await createTestApp();
	});

	afterAll(async () => {
		await testSetup.app.close();
	});

	it("should resolve public query without auth", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Content-Type", "application/json")
			.send({ query: "{ publicHello }" })
			.expect(200);

		expect(response.body?.data?.publicHello).toBe("ok");
	});

	it("should resolve optional query without auth as object with authenticated=false", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Content-Type", "application/json")
			.send({ query: "{ optionalAuthenticated { authenticated userId } }" })
			.expect(200);

		expect(response.body?.data?.optionalAuthenticated).toMatchObject({
			authenticated: false,
			userId: null,
		});
	});

	it("should require auth for protected query", async () => {
		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Content-Type", "application/json")
			.send({ query: "{ protectedUserId { userId } }" })
			.expect(200);

		expect(Array.isArray(response.body?.errors)).toBe(true);
	});

	it("should resolve protected query with auth", async () => {
		const signUp = await testSetup.auth.api.signUpEmail({
			body: {
				name: faker.person.fullName(),
				email: faker.internet.email(),
				password: faker.internet.password({ length: 10 }),
			},
		});

		const response = await request(testSetup.app.getHttpServer())
			.post("/graphql")
			.set("Content-Type", "application/json")
			.set("Authorization", `Bearer ${signUp.token}`)
			.send({ query: "{ protectedUserId { userId } }" })
			.expect(200);

		expect(response.body?.data?.protectedUserId).toMatchObject({
			userId: signUp.user.id,
		});
	});

	describe("session reads with guards on field resolvers", () => {
		let token: string;

		beforeAll(async () => {
			const signUp = await testSetup.auth.api.signUpEmail({
				body: {
					name: faker.person.fullName(),
					email: faker.internet.email(),
					password: faker.internet.password({ length: 10 }),
				},
			});

			token = signUp.token ?? "";
		});

		function send(query: string) {
			return request(testSetup.app.getHttpServer())
				.post("/graphql")
				.set("Authorization", `Bearer ${token}`)
				.send({ query })
				.expect(200);
		}

		it("should read the session once for every field of a query", async () => {
			const getSession = vi.spyOn(testSetup.auth.api, "getSession");

			const response = await send("{ items { id label } }");

			expect(response.body.data.items).toHaveLength(3);
			expect(getSession).toHaveBeenCalledTimes(1);
			getSession.mockRestore();
		});

		it("should read the session again for the next request", async () => {
			const getSession = vi.spyOn(testSetup.auth.api, "getSession");

			await send("{ items { id label } }");
			await send("{ items { id label } }");

			expect(getSession).toHaveBeenCalledTimes(2);
			getSession.mockRestore();
		});

		it("should read the session for each guarded field of a mutation", async () => {
			const getSession = vi.spyOn(testSetup.auth.api, "getSession");

			const response = await send("mutation { touchItem { id label } }");

			expect(response.body.data.touchItem.label).toBe("item 1");
			expect(getSession).toHaveBeenCalledTimes(2);
			getSession.mockRestore();
		});
	});
});
