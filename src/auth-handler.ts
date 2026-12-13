import type { IncomingMessage, ServerResponse } from "node:http";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { toNodeHandler } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import {
	type AuthModuleOptions,
	MODULE_OPTIONS_TOKEN,
} from "./auth-module-options.ts";

type ParsedRequest = IncomingMessage & {
	originalUrl?: string;
	body?: Record<string, string | string[]> | string;
	rawBody?: Buffer;
};

/**
 * Serves the Better Auth routes from the application's HTTP adapter.
 */
@Injectable()
export class AuthHandler {
	private readonly basePath: string;
	private readonly logger = new Logger("AuthModule");

	constructor(
		@Inject(HttpAdapterHost)
		private readonly adapterHost: HttpAdapterHost,
		@Inject(MODULE_OPTIONS_TOKEN)
		private readonly options: AuthModuleOptions,
	) {
		const { basePath = "/api/auth" } = options.auth.options;

		this.basePath = `/${basePath.replace(/^\/+|\/+$/g, "")}`;
	}

	mount(): void {
		if (this.options.disableHandler) return;

		const mountOnAdapter: Record<string, () => void> = {
			hono: () => this.mountOnHono(),
			fastify: () => this.mountOnFastify(),
		};
		const adapterType = this.adapterHost.httpAdapter.getType();
		const mount = mountOnAdapter[adapterType] ?? (() => this.mountOnNode());

		mount();
		this.logger.log(`AuthModule initialized BetterAuth on '${this.basePath}'`);
	}

	private mountOnHono(): void {
		const { auth, middleware } = this.options;
		if (middleware) {
			this.logger.warn(
				"`middleware` is not supported with the Hono adapter and will be ignored.",
			);
		}

		this.adapterHost.httpAdapter
			.getInstance()
			.all(`${this.basePath}/*`, (ctx: { req: { raw: Request } }) =>
				auth.handler(ctx.req.raw),
			);
	}

	private mountOnFastify(): void {
		const fastify: FastifyInstance = this.adapterHost.httpAdapter.getInstance();
		const handler = toNodeHandler(this.options.auth);

		fastify.register(async (scope) => {
			scope.removeAllContentTypeParsers();
			scope.addContentTypeParser("*", (_request, _payload, done) => done(null));
			scope.all(`${this.basePath}/*`, async ({ raw }, reply) => {
				await this.run(raw, reply.raw, () => {
					reply.hijack();
					for (const [name, value] of Object.entries(reply.getHeaders())) {
						if (value !== undefined) reply.raw.setHeader(name, value);
					}

					return handler(raw, reply.raw);
				});
			});
		});
	}

	private mountOnNode(): void {
		const handler = toNodeHandler(this.options.auth);

		this.adapterHost.httpAdapter.use(
			(req: ParsedRequest, res: ServerResponse, next: () => void) => {
				const { originalUrl = req.url } = req;
				const isAuthRoute =
					originalUrl === this.basePath ||
					originalUrl?.startsWith(`${this.basePath}/`);
				if (!isAuthRoute) return next();

				this.restoreBody(req);
				return this.run(req, res, () => handler(req, res));
			},
		);
	}

	private restoreBody(req: ParsedRequest): void {
		if (req.body === undefined) return;
		if (req.rawBody) {
			req.body = req.rawBody.toString("utf8");
			return;
		}

		const isForm = req.headers["content-type"]?.startsWith(
			"application/x-www-form-urlencoded",
		);
		if (!isForm) return;

		if (typeof req.body === "string") return;

		const params = new URLSearchParams();
		for (const [key, value] of Object.entries(req.body)) {
			if (Array.isArray(value)) {
				for (const item of value) params.append(key, item);
			} else {
				params.append(key, value);
			}
		}
		req.body = params.toString();
	}

	private run(
		req: IncomingMessage,
		res: ServerResponse,
		handle: () => Promise<void>,
	): Promise<void> {
		const { middleware } = this.options;
		if (!middleware) return handle();

		return new Promise((resolve, reject) => {
			const next = (error?: unknown) => {
				if (error) return reject(error);
				resolve(handle());
			};

			Promise.resolve(middleware(req, res, next)).catch(reject);
		});
	}
}
