import "reflect-metadata";
import { Test, type TestingModule } from "@nestjs/testing";
import {
	Module,
	type INestApplication,
	type NestApplicationOptions,
} from "@nestjs/common";
import { GraphQLModule } from "@nestjs/graphql";
import { ApolloDriver, type ApolloDriverConfig } from "@nestjs/apollo";
import type { Request, Response } from "express";
import { bearer } from "better-auth/plugins/bearer";
import { AuthModule } from "../../src/index.ts";
import { betterAuth } from "better-auth";
import { TestController } from "./test-controller.ts";
import { ItemResolver, TestResolver } from "./test-resolver.ts";
import { TestGateway } from "./test-gateway.ts";
import { admin } from "better-auth/plugins/admin";
import { adminAc, userAc } from "better-auth/plugins/admin/access";
import type { AuthModuleExtras, AuthModuleOptions } from "../../src/index.ts";
import { createTestHttpAdapter, initTestApplication } from "./http-adapter.ts";

type BetterAuthOptions = Parameters<typeof betterAuth>[0];
export type TestModuleOptions = Omit<AuthModuleOptions, "auth"> &
	AuthModuleExtras;
type TestHttpAdapter = ReturnType<typeof createTestHttpAdapter>;

// Create Better Auth instance factory
export function createTestAuth(authOptions?: Partial<BetterAuthOptions>) {
	return betterAuth({
		basePath: "/api/auth",
		emailAndPassword: {
			enabled: true,
		},
		plugins: [
			bearer(),
			admin({
				roles: {
					admin: adminAc,
					moderator: userAc, // moderator has same permissions as user but is a different custom role
					user: userAc,
				},
			}),
		],
		...authOptions,
	});
}

const graphqlContext =
	process.env.TEST_HTTP_ADAPTER === "fastify"
		? (req: unknown, reply: unknown) => ({ req, reply })
		: ({ req, res }: { req: Request; res: Response }) => ({ req, res });

// Test app module factory
export function createTestAppModule(
	async: boolean,
	auth: ReturnType<typeof createTestAuth>,
	options?: TestModuleOptions,
) {
	const { isGlobal, disableGlobalAuthGuard, ...moduleOptions } = options ?? {};
	const authOptions: AuthModuleOptions = {
		auth,
		defaultMethods: ["session", "bearer"],
		...moduleOptions,
	};
	const authModule = async
		? AuthModule.forRootAsync({
				isGlobal,
				disableGlobalAuthGuard,
				useFactory: async () => authOptions,
			})
		: AuthModule.forRoot({ isGlobal, disableGlobalAuthGuard, ...authOptions });

	@Module({
		imports: [
			authModule,
			GraphQLModule.forRoot<ApolloDriverConfig>({
				driver: ApolloDriver,
				autoSchemaFile: true,
				path: "/graphql",
				fieldResolverEnhancers: ["guards"],
				context: graphqlContext,
			}),
		],
		controllers: [TestController],
		providers: [TestResolver, ItemResolver, TestGateway],
	})
	class AppModule {}

	return AppModule;
}

// Factory function to create and configure a test NestJS application
export interface TestAppOptions {
	globalPrefix?: string;
	nest?: NestApplicationOptions;
	initialize?: boolean;
	authOptions?: Partial<BetterAuthOptions>;
	configureAdapter?: (adapter: TestHttpAdapter) => Promise<void> | void;
}

export async function createTestNestApplication(
	moduleRef: TestingModule,
	appOptions?: TestAppOptions,
) {
	const adapter = createTestHttpAdapter();

	await appOptions?.configureAdapter?.(adapter);

	const app = moduleRef.createNestApplication(adapter, appOptions?.nest);

	if (appOptions?.globalPrefix) {
		app.setGlobalPrefix(appOptions.globalPrefix);
	}

	if (appOptions?.initialize !== false) {
		await initTestApplication(app);
	}

	return app;
}

export async function createTestApp(
	options?: TestModuleOptions,
	async = false,
	appOptions?: TestAppOptions,
) {
	const auth = createTestAuth(appOptions?.authOptions);
	const AppModule = createTestAppModule(async, auth, options);

	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();

	const app = await createTestNestApplication(moduleRef, appOptions);

	return { app, auth };
}

export interface TestAppSetup {
	app: INestApplication;
	auth: ReturnType<typeof createTestAuth>;
}
