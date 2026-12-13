# NestJS Better Auth Integration

A comprehensive NestJS integration library for [Better Auth](https://www.better-auth.com/), providing seamless authentication and authorization for your NestJS applications.

> [!NOTE]
> These are the docs for **v3**, which is in release candidate and installs from the `next` tag.
>
> For v2, the current stable version, read the [v2 docs](https://github.com/ThallesP/nestjs-better-auth/tree/v2#readme).

## Installation

Install the library in your NestJS project:

```bash
# Using npm
npm install @thallesp/nestjs-better-auth@next

# Using yarn
yarn add @thallesp/nestjs-better-auth@next

# Using pnpm
pnpm add @thallesp/nestjs-better-auth@next

# Using bun
bun add @thallesp/nestjs-better-auth@next
```

## Prerequisites

- Node.js 22.22.1 or newer (ESM-only package)
- NestJS 11 or 12
- Better Auth 1.5 or newer, installed and configured ([installation guide](https://www.better-auth.com/docs/installation))

## Basic Setup

Import `AuthModule` in your root module:

```ts title="app.module.ts"
import { Module } from "@nestjs/common";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import { auth } from "./auth";

@Module({
  imports: [AuthModule.forRoot({ auth })],
})
export class AppModule {}
```

That is all. The module serves the Better Auth routes on your `basePath` (default `/api/auth`) and guards every other route.

Nest's body parser stays on, and `rawBody: true` in `NestFactory.create()` works as usual. Turn `rawBody` on if a Better Auth plugin verifies a webhook signature (Stripe, for example), so Better Auth receives the exact bytes that were signed.

CORS is your application's: `app.enableCors()` or the `cors` option of `NestFactory.create()` covers the Better Auth routes too. Remember `credentials: true` when the browser sends cookies.

### Type it once

Tell the library about your `auth` instance and every type follows from it: the session, `AuthService`, and the auth methods your plugins provide.

```ts title="auth.ts"
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  // ...
});

declare module "@thallesp/nestjs-better-auth" {
  interface AuthRegistry {
    auth: typeof auth;
  }
}
```

## Route Protection

An `AuthGuard` is registered globally. Every HTTP, GraphQL and WebSocket handler needs an authenticated caller unless you say otherwise:

```ts
import { Controller, Get } from "@nestjs/common";
import {
  Auth,
  type AuthContext,
  OptionalAuth,
  Public,
} from "@thallesp/nestjs-better-auth";

@Controller("posts")
export class PostsController {
  @Get("mine")
  mine(@Auth() auth: AuthContext<"session">) {
    return auth.user.id;
  }

  @OptionalAuth()
  @Get("featured")
  featured(@Auth() auth: AuthContext<"session"> | null) {
    return auth ? `Hi ${auth.user.name}` : "Sign in to save posts";
  }

  @Public()
  @Get("health")
  health() {
    return { ok: true };
  }
}
```

- `@Public()` skips authentication. Better Auth is not called at all, so the route keeps working when the session store is down and `@Auth()` is always `undefined`. Use it for health checks and webhooks.
- `@OptionalAuth()` authenticates when it can and lets the request through when it cannot.
- On a `@Public()` controller, a handler with an auth decorator of its own (`@Roles()`, `@AuthMethods()`, `@OptionalAuth()`...) is authenticated.

Neither is related to Better Auth's `anonymous` plugin, which signs guests in as real users (see [Auth Methods](#auth-methods)).

Handlers of other transports (microservices, queues) are not authenticated by this guard.

## Auth Methods

An auth method is a way of proving who is calling. `@Auth()` injects the result, and `AuthContext<...>` names the methods the route allows:

| Method | Available | Proves | `@Auth()` gives |
| --- | --- | --- | --- |
| `"session"` | always | the session cookie | `user`, `session` |
| `"bearer"` | `bearer` plugin | `Authorization: Bearer <session token>` | `user`, `session` |
| `"anonymous"` | `anonymous` plugin | a guest session (`user.isAnonymous`) | `user`, `session` |
| `"apiKey"` | `@better-auth/api-key` plugin | the `x-api-key` header | `key` |
| `"jwt"` | `jwt` plugin | `Authorization: Bearer <JWT>` | `payload` |

A route without `@AuthMethods()` accepts `defaultMethods`, which defaults to `["session"]`. If you use bearer tokens or anonymous sessions across most routes, add them to `defaultMethods` in `AuthModule.forRoot()`.

`@AuthMethods()` is a whitelist: the route accepts those methods and nothing else, tried in order.

```ts
@AuthMethods("apiKey")
@Get("export")
export(@Auth() auth: AuthContext<"apiKey">) {
  return this.exports.forOwner(auth.key.referenceId);
}

@AuthMethods("session", "apiKey")
@Get("items")
items(@Auth() auth: AuthContext<"session" | "apiKey">) {
  if (auth.method === "apiKey") return this.items.forOwner(auth.key.referenceId);

  return this.items.forOwner(auth.user.id);
}

@AuthMethods("session")
@Post("billing")
billing(@Auth() auth: AuthContext<"session">) {
  // guests and bearer tokens get 401 here
}
```

`auth.key.referenceId` is the owner ID stored by Better Auth's API key plugin: a `userId` by default, or an `organizationId` when configured with `references: "organization"`.

With `AuthRegistry` set, naming a method whose plugin is not installed is a compile error.

### Your own methods

A method is a function that returns who is calling, or `null` when the request is not its (so the guard tries the next allowed method, or returns 401 if none match). Throw a Nest `HttpException` (such as `ForbiddenException` for 403) to reject the request immediately without trying later methods. Use custom methods for your own key table, an internal service token, or a narrower kind of session:

```ts title="auth-methods.ts"
import type { AuthMethodInput } from "@thallesp/nestjs-better-auth";

export function createAuthMethods(keys: PartnerKeysService) {
  return {
    partner: async ({ headers }: AuthMethodInput) => {
      const partner = await keys.find(headers.get("x-partner-key"));
      if (!partner) return null;

      return { partner };
    },
    verified: async ({ getSession }: AuthMethodInput) => {
      const session = await getSession();
      if (!session?.user.emailVerified) return null;

      return session;
    },
  };
}

declare module "@thallesp/nestjs-better-auth" {
  interface AuthRegistry {
    methods: ReturnType<typeof createAuthMethods>;
  }
}
```

```ts title="app.module.ts"
AuthModule.forRootAsync({
  imports: [PartnersModule],
  inject: [PartnerKeysService],
  useFactory: (keys: PartnerKeysService) => ({
    auth,
    methods: createAuthMethods(keys),
  }),
});
```

```ts
@AuthMethods("partner")
@Get("orders")
orders(@Auth() auth: AuthContext<"partner">) {
  return this.orders.forPartner(auth.partner.id);
}
```

A method named like a built-in one replaces it.

## Roles and Permissions

These run after authentication and answer 403 when the caller does not qualify:

```ts
@Roles(["admin"])                                // user.role (admin plugin)
@Permissions({ project: ["create", "update"] })  // admin plugin access control

@OrgRoles(["owner", "admin"])                    // organization plugin member role
@OrgPermissions({ project: ["create"] })         // organization plugin access control
```

- `@Roles()` and `@OrgRoles()` are separate on purpose: an organization admin is not a system admin.
- `@OrgPermissions()` accepts both an active organization member session and an organization-owned API key (`references: "organization"`, where `auth.key.referenceId` is the `organizationId`). User-owned API keys are denied with 403.
- A key is organization-owned when its `configId` is in the module's `orgApiKeyConfigIds`. List there every API key configuration with `references: "organization"`; without it every API key is denied on these routes.
- `@OrgPermissions()` checks the key's own `permissions` for an organization-owned API key, and `@Permissions()` checks the key's own `permissions` for any API key.
- A key has no user or member role, so `@Roles()` and `@OrgRoles()` deny API keys.
- On an `@OptionalAuth()` route that carries one of these, a caller who is not signed in gets 401.
- If a route only needs an active organization member without a specific role or permission, check `auth.session.activeOrganizationId` / `authService.api.getActiveMember({ headers })`, or define a custom auth method so `@Auth()` injects a non-null `organizationId: string`:

```ts
// In AuthModule.forRoot({ auth, methods: { org: ... } })
org: async ({ headers, getSession }: AuthMethodInput) => {
  const session = await getSession();
  if (!session?.session.activeOrganizationId) return null;

  const member = await auth.api.getActiveMember({ headers }).catch(() => null);
  if (!member) return null;

  return { ...session, member, organizationId: member.organizationId };
},
```

Example of a mixed session and organization API key route:

```ts
@AuthMethods("session", "apiKey")
@OrgPermissions({ task: ["create"] })
@Post("tasks")
createTask(@Auth() auth: AuthContext<"session" | "apiKey">) {
  const organizationId =
    auth.method === "apiKey"
      ? auth.key.referenceId
      : auth.session.activeOrganizationId!;
  return this.tasks.create(organizationId);
}
```

## GraphQL and WebSockets

GraphQL resolvers are guarded like controllers, and `@Auth()` works in them. With `fieldResolverEnhancers: ["guards"]`, every field of a query shares one session read.

On Fastify, put the reply in your GraphQL context so renewed session cookies reach the response:

```ts
GraphQLModule.forRoot({
  // ...
  context: (request, reply) => ({ req: request, reply }),
});
```

WebSocket gateways need the guard applied explicitly:

```ts
@WebSocketGateway({ path: "/ws" })
@UseGuards(AuthGuard)
export class EventsGateway {}
```

## Hooks

### Hook Decorators

> [!IMPORTANT]
> To use `@Hook`, `@BeforeHook`, `@AfterHook`, set `hooks: {}` (empty object) in your `betterAuth(...)` config. You can still add your own Better Auth hooks; `hooks: {}` (empty object) is just the minimum required.

Minimal Better Auth setup with hooks enabled:

```ts title="auth.ts"
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  basePath: "/api/auth",
  // other better-auth options...
  hooks: {}, // minimum required to use hooks. read above for more details.
});
```

Create custom hooks that integrate with NestJS's dependency injection:

```ts title="hooks/sign-up.hook.ts"
import { Injectable } from "@nestjs/common";
import {
  BeforeHook,
  Hook,
  AuthHookContext,
} from "@thallesp/nestjs-better-auth";
import { SignUpService } from "./sign-up.service";

@Hook()
@Injectable()
export class SignUpHook {
  constructor(private readonly signUpService: SignUpService) {}

  @BeforeHook("/sign-up/email")
  async handle(ctx: AuthHookContext) {
    // Custom logic like enforcing email domain registration
    // Can throw APIError if validation fails
    await this.signUpService.execute(ctx);
  }
}
```

Register your hooks in a module:

```ts title="app.module.ts"
import { Module } from "@nestjs/common";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import { SignUpHook } from "./hooks/sign-up.hook";
import { SignUpService } from "./sign-up.service";
import { auth } from "./auth";

@Module({
  imports: [AuthModule.forRoot({ auth })],
  providers: [SignUpHook, SignUpService],
})
export class AppModule {}
```

A hook's return value works as in Better Auth: a `@BeforeHook` can return `{ context }` to change the request, or a response to answer it. The hooks set in `betterAuth(...)` run first and keep theirs.

### Database Hook Decorators

> [!IMPORTANT]
> To use `@DatabaseHook`, `@BeforeCreate`, `@AfterCreate`, `@BeforeUpdate`, `@AfterUpdate`, `@BeforeDelete`, `@AfterDelete`, set `databaseHooks: {}` (empty object) in your `betterAuth(...)` config.

Database hooks let you hook into the lifecycle of core database operations (create, update, delete) for Better Auth models (`user`, `session`, `account`, `verification`).

Minimal Better Auth setup with database hooks enabled:

```ts title="auth.ts"
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  // other better-auth options...
  databaseHooks: {}, // empty object is the minimum required
});
```

Create database hooks that integrate with NestJS's dependency injection:

```ts title="hooks/user-create.hook.ts"
import { Injectable } from "@nestjs/common";
import {
  DatabaseHook,
  BeforeCreate,
  AfterCreate,
  type DatabaseHookPayload,
} from "@thallesp/nestjs-better-auth";
import { EmailService } from "./email.service";

@DatabaseHook()
@Injectable()
export class UserCreateHook {
  constructor(private readonly emailService: EmailService) {}

  @BeforeCreate("user")
  async beforeUserCreate(user: DatabaseHookPayload<"user">) {
    return {
      data: {
        ...user,
        firstName: user.name.split(" ")[0],
        lastName: user.name.split(" ")[1],
      },
    };
  }

  @AfterCreate("user")
  async afterUserCreate(user: DatabaseHookPayload<"user">) {
    await this.emailService.sendWelcomeEmail(user.email);
  }
}
```

Register your database hooks in a module:

```ts title="app.module.ts"
import { Module } from "@nestjs/common";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import { UserCreateHook } from "./hooks/user-create.hook";
import { EmailService } from "./email.service";
import { auth } from "./auth";

@Module({
  imports: [AuthModule.forRoot({ auth })],
  providers: [UserCreateHook, EmailService],
})
export class AppModule {}
```

Available method decorators:

| Decorator | Description |
|-----------|-------------|
| `@BeforeCreate(model)` | Runs before a record is created |
| `@AfterCreate(model)` | Runs after a record is created |
| `@BeforeUpdate(model)` | Runs before a record is updated |
| `@AfterUpdate(model)` | Runs after a record is updated |
| `@BeforeDelete(model)` | Runs before a record is deleted |
| `@AfterDelete(model)` | Runs after a record is deleted |

Where `model` is one of: `"user"`, `"session"`, `"account"`, `"verification"`.

`before` hooks can return `false` to abort the operation, or `{ data: ... }` to modify the data before it's written. `after` hooks are for side effects only. When several hooks run on the same operation, the one from your `betterAuth()` config runs first, then each provider in turn, and each receives the record as changed by the ones before it.

## AuthService

`AuthService` gives you the Better Auth instance, typed from `AuthRegistry`:

```ts
import { Controller, Get, Req } from "@nestjs/common";
import { AuthService } from "@thallesp/nestjs-better-auth";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";

@Controller("users")
export class UsersController {
  constructor(private readonly authService: AuthService) {}

  @Get("accounts")
  accounts(@Req() req: Request) {
    return this.authService.api.listUserAccounts({
      headers: fromNodeHeaders(req.headers),
    });
  }
}
```

Outside a guarded handler (an interceptor, a tRPC context), `authService.getSession(req.headers)` reads the session from Node request headers.

## Request Object Access

The guard also leaves the result on the request, for interceptors and tools like Sentry:

- `req.auth`: what `@Auth()` injects
- `req.user`: the user, or `null` for methods without one
- `req.session`: `{ user, session }` for session-backed methods, otherwise `null`

## Module Options

```ts
AuthModule.forRoot({
  auth,
  methods: { /* your own auth methods */ },
  defaultMethods: ["session", "apiKey"],
  apiKeyHeader: "x-api-key",
  orgApiKeyConfigIds: ["org"],
  disableHandler: false,
  middleware: (req, res, next) => next(),
  isGlobal: true,
  disableGlobalAuthGuard: false,
});
```

| Option | Default | Description |
| --- | --- | --- |
| `auth` | required | Your Better Auth instance. |
| `methods` | none | Your own auth methods, by name. |
| `defaultMethods` | `["session"]` | The methods a route accepts without `@AuthMethods()`. |
| `apiKeyHeader` | `"x-api-key"` | The header the `"apiKey"` method reads. Set it when the plugin uses another one. |
| `orgApiKeyConfigIds` | `[]` | The `configId` of every API key configuration with `references: "organization"`. Only their keys pass `@OrgPermissions()`. |
| `disableHandler` | `false` | Do not serve the Better Auth routes from this application, for services that only guard routes. |
| `middleware` | none | `(req, res, next)` around the Better Auth handler, for request-scoped libraries such as MikroORM's `RequestContext`. Not supported on Hono. |
| `isGlobal` | `true` | Register the module globally. |
| `disableGlobalAuthGuard` | `false` | Do not register `AuthGuard` globally; apply it yourself with `@UseGuards(AuthGuard)`. |

`forRootAsync()` takes `imports`, `inject` and a `useFactory` that returns the options above. `isGlobal` and `disableGlobalAuthGuard` go next to `useFactory`, not in what it returns.

## Adapters

Express, Fastify, Nest's Node adapter (`@nestjs/platform-node`) and Hono adapters are supported with no extra setup. The Nest global prefix is not applied to the Better Auth routes; change `basePath` in your `betterAuth()` config instead.

On Express and the Node adapter, Nest parses a JSON or form body before Better Auth sees it and the module hands it back in the same format. Enable Nest's `rawBody: true` when the exact bytes matter.

## Migrating from v2

1. Remove `bodyParser: false` from `NestFactory.create()`, and the `bodyParser`, `disableBodyParser` and `enableRawBodyParser` module options. Configure body parsing on Nest itself (`rawBody: true`, `app.useBodyParser()`).
2. The module no longer sets CORS from `trustedOrigins`. Call `app.enableCors({ origin, credentials: true })` and remove `disableTrustedOriginsCors`.
3. `disableControllers` is now `disableHandler`, and it goes in the module options.
4. `@Public()` no longer reads the session. Routes that were public but still used the session should use `@OptionalAuth()`.
5. Replace the removed v2 decorators:

   | v2 | v3 |
   | --- | --- |
   | `@AllowAnonymous()`, `@Optional()` | `@OptionalAuth()`, or `@Public()` to skip authentication |
   | `@Session() session: UserSession` | `@Auth() auth: AuthContext<"session">` |
   | `@RequireActiveOrg()` | Check `auth.session.activeOrganizationId` / `getActiveMember`, or use a custom auth method |
   | `@UserHasPermission({ permission })` | `@Permissions(permission)` |
   | `@MemberHasPermission({ permissions })` | `@OrgPermissions(permissions)` |

6. `defaultMethods` is now strictly `["session"]`. If your app accepts bearer tokens or anonymous sessions across routes without `@AuthMethods()`, set `defaultMethods: ["session", "bearer"]` (or include `"anonymous"`) in `AuthModule.forRoot()`.
7. `AuthService<typeof auth>` and `UserSession<typeof auth>` still work; with `AuthRegistry` set the type argument is no longer needed.
8. `AuthModule.forRootAsync()` takes `useFactory` only (`useClass` and `useExisting` are gone), and the two-argument `forRoot(auth, options)` is removed.
9. Microservice handlers are no longer rejected by the global guard.

## Community

Questions, ideas or just want to talk? Come say hi on [Discord](https://discord.gg/pF5wfWZMSH).
