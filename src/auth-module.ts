import { Inject, Module } from "@nestjs/common";
import type {
	DynamicModule,
	NestModule,
	OnModuleInit,
	Provider,
} from "@nestjs/common";
import {
	APP_GUARD,
	DiscoveryModule,
	DiscoveryService,
	MetadataScanner,
} from "@nestjs/core";
import { createAuthMiddleware } from "better-auth/api";
import { AuthGuard } from "./auth-guard.ts";
import { AuthHandler } from "./auth-handler.ts";
import {
	type AuthModuleAsyncOptions,
	type AuthModuleExtras,
	type AuthModuleOptions,
	MODULE_OPTIONS_TOKEN,
} from "./auth-module-options.ts";
import { AuthService } from "./auth-service.ts";
import { Authenticator } from "./authenticator.ts";
import type {
	AuthHookContext,
	DatabaseHookModel,
	DatabaseHookOperation,
} from "./decorators.ts";
import {
	AFTER_DATABASE_HOOK_KEY,
	AFTER_HOOK_KEY,
	BEFORE_DATABASE_HOOK_KEY,
	BEFORE_HOOK_KEY,
	DATABASE_HOOK_KEY,
	HOOK_KEY,
} from "./symbols.ts";

type ConfiguredHook<Result> = (
	ctx: AuthHookContext & { returnHeaders: true },
) => Promise<{ headers: Headers; response: Result }>;

type BeforeHookResult =
	| { context?: Partial<AuthHookContext> }
	| null
	| undefined;

type BeforeHookMethod = (
	ctx: AuthHookContext,
) => BeforeHookResult | Promise<BeforeHookResult>;

type AfterHookMethod = (ctx: AuthHookContext) => unknown;

type DatabaseHookResult = false | { data?: object } | undefined;

type BeforeDatabaseHook = (
	data: object,
	...context: unknown[]
) => DatabaseHookResult | Promise<DatabaseHookResult>;

type AfterDatabaseHook = (...args: unknown[]) => unknown;

type DatabaseHookTarget = {
	model: DatabaseHookModel;
	operation: DatabaseHookOperation;
};

/**
 * Serves Better Auth from a NestJS application and guards its routes.
 */
@Module({ imports: [DiscoveryModule] })
export class AuthModule implements NestModule, OnModuleInit {
	private static readonly HOOKS = [
		{ metadataKey: BEFORE_HOOK_KEY, hookType: "before" },
		{ metadataKey: AFTER_HOOK_KEY, hookType: "after" },
	] as const;

	private static readonly DATABASE_HOOKS = [
		{ metadataKey: BEFORE_DATABASE_HOOK_KEY, hookType: "before" },
		{ metadataKey: AFTER_DATABASE_HOOK_KEY, hookType: "after" },
	] as const;

	constructor(
		@Inject(DiscoveryService)
		private readonly discoveryService: DiscoveryService,
		@Inject(MetadataScanner)
		private readonly metadataScanner: MetadataScanner,
		@Inject(AuthHandler)
		private readonly handler: AuthHandler,
		@Inject(MODULE_OPTIONS_TOKEN)
		private readonly options: AuthModuleOptions,
	) {}

	static forRoot({
		isGlobal,
		disableGlobalAuthGuard,
		...options
	}: AuthModuleOptions & AuthModuleExtras): DynamicModule {
		return AuthModule.define(
			{ provide: MODULE_OPTIONS_TOKEN, useValue: options },
			{ isGlobal, disableGlobalAuthGuard },
		);
	}

	static forRootAsync({
		imports,
		inject,
		useFactory,
		...extras
	}: AuthModuleAsyncOptions): DynamicModule {
		return {
			...AuthModule.define(
				{ provide: MODULE_OPTIONS_TOKEN, inject, useFactory },
				extras,
			),
			imports,
		};
	}

	private static define(
		optionsProvider: Provider,
		{ isGlobal = true, disableGlobalAuthGuard = false }: AuthModuleExtras,
	): DynamicModule {
		const globalGuard = { provide: APP_GUARD, useExisting: AuthGuard };

		return {
			module: AuthModule,
			global: isGlobal,
			providers: [
				optionsProvider,
				AuthService,
				AuthHandler,
				Authenticator,
				AuthGuard,
				...(disableGlobalAuthGuard ? [] : [globalGuard]),
			],
			exports: [MODULE_OPTIONS_TOKEN, AuthService, Authenticator, AuthGuard],
		};
	}

	configure(): void {
		this.handler.mount();
	}

	onModuleInit(): void {
		this.registerHooks();
		this.registerDatabaseHooks();
	}

	private registerHooks(): void {
		const providers = this.providersMarked(HOOK_KEY);
		const { hooks } = this.options.auth.options;

		if (providers.length > 0 && typeof hooks !== "object") {
			throw new Error(
				"Detected @Hook providers but Better Auth 'hooks' are not configured. Add 'hooks: {}' to your betterAuth(...) options.",
			);
		}

		for (const [instance, method] of this.methodsOf(providers)) {
			for (const { metadataKey, hookType } of AuthModule.HOOKS) {
				if (!Reflect.hasMetadata(metadataKey, method)) continue;

				const path: string | undefined = Reflect.getMetadata(
					metadataKey,
					method,
				);
				const chain = {
					before: AuthModule.chainBeforeHook,
					after: AuthModule.chainAfterHook,
				}[hookType];

				hooks[hookType] = chain(hooks[hookType], method.bind(instance), path);
			}
		}
	}

	private static chainBeforeHook(
		configured: ConfiguredHook<BeforeHookResult> | undefined,
		method: BeforeHookMethod,
		path?: string,
	) {
		return createAuthMiddleware(async (ctx) => {
			const first = await AuthModule.resultOf(configured, ctx);
			const isResponse =
				typeof first === "object" && first !== null && !first.context;
			if (isResponse) return first;
			if (path && path !== ctx.path) return first;

			const next = await method({ ...ctx, ...first?.context });
			if (!first?.context || !next?.context) return next ?? first;

			return { context: { ...first.context, ...next.context } };
		});
	}

	private static chainAfterHook(
		configured: ConfiguredHook<unknown> | undefined,
		method: AfterHookMethod,
		path?: string,
	) {
		return createAuthMiddleware(async (ctx) => {
			const first = await AuthModule.resultOf(configured, ctx);
			if (first !== undefined) ctx.context.returned = first;
			if (path && path !== ctx.path) return first;

			return (await method(ctx)) ?? first;
		});
	}

	private static async resultOf<Result>(
		hook: ConfiguredHook<Result> | undefined,
		ctx: AuthHookContext,
	) {
		if (!hook) return undefined;

		const { headers, response } = await hook({ ...ctx, returnHeaders: true });
		for (const [name, value] of headers) {
			if (name === "set-cookie") ctx.responseHeaders.append(name, value);
			else ctx.setHeader(name, value);
		}

		return response;
	}

	private registerDatabaseHooks(): void {
		const providers = this.providersMarked(DATABASE_HOOK_KEY);
		const { databaseHooks } = this.options.auth.options;

		if (providers.length > 0 && typeof databaseHooks !== "object") {
			throw new Error(
				"Detected @DatabaseHook providers but Better Auth 'databaseHooks' is not configured. Add an empty 'databaseHooks: {}' object to your betterAuth(...) options.",
			);
		}

		for (const [instance, method] of this.methodsOf(providers)) {
			for (const { metadataKey, hookType } of AuthModule.DATABASE_HOOKS) {
				if (!Reflect.hasMetadata(metadataKey, method)) continue;

				const { model, operation }: DatabaseHookTarget = Reflect.getMetadata(
					metadataKey,
					method,
				);
				databaseHooks[model] ??= {};
				databaseHooks[model][operation] ??= {};

				const operationHooks = databaseHooks[model][operation];
				const chain = {
					before: this.chainBeforeDatabaseHook,
					after: this.chainAfterDatabaseHook,
				}[hookType];

				operationHooks[hookType] = chain(
					operationHooks[hookType],
					method.bind(instance),
				);
			}
		}
	}

	private chainBeforeDatabaseHook(
		configured: BeforeDatabaseHook | undefined,
		method: BeforeDatabaseHook,
	): BeforeDatabaseHook {
		return async (data, ...context) => {
			const first = await configured?.(data, ...context);
			if (first === false) return false;

			const next = await method({ ...data, ...first?.data }, ...context);
			if (next === false) return false;
			if (!first?.data && !next?.data) return undefined;

			return { data: { ...first?.data, ...next?.data } };
		};
	}

	private chainAfterDatabaseHook(
		configured: AfterDatabaseHook | undefined,
		method: AfterDatabaseHook,
	): AfterDatabaseHook {
		return async (...args) => {
			await configured?.(...args);
			await method(...args);
		};
	}

	private providersMarked(metadataKey: symbol) {
		return this.discoveryService
			.getProviders()
			.filter(
				({ metatype }) =>
					metatype && Reflect.getMetadata(metadataKey, metatype),
			);
	}

	private methodsOf(providers: { instance: object }[]) {
		return providers.flatMap(({ instance }) => {
			const prototype = Object.getPrototypeOf(instance);

			return this.metadataScanner
				.getAllMethodNames(prototype)
				.map((name) => [instance, prototype[name]] as const);
		});
	}
}
