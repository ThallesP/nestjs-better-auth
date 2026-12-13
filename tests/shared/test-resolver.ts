import {
	Field,
	Mutation,
	ObjectType,
	Parent,
	Query,
	ResolveField,
	Resolver,
} from "@nestjs/graphql";
import { AllowAnonymous, OptionalAuth, Roles } from "../../src/decorators.ts";
import { Session } from "../../src/decorators.ts";
import type { UserSession } from "../../src/index.ts";

@ObjectType()
class ProtectedUserIdResult {
	@Field({ nullable: true })
	userId?: string;
}

@ObjectType()
class OptionalAuthenticatedResult {
	@Field()
	authenticated!: boolean;

	@Field(() => String, { nullable: true })
	userId?: string;
}

@Resolver()
export class TestResolver {
	@AllowAnonymous()
	@Query(() => String)
	publicHello(): string {
		return "ok";
	}

	@OptionalAuth()
	@Query(() => OptionalAuthenticatedResult)
	optionalAuthenticated(@Session() session: UserSession) {
		return {
			authenticated: !!session,
			userId: session?.user?.id,
		};
	}

	@Roles(["admin"])
	@Query(() => String)
	adminProtected(): string {
		return "admin ok";
	}

	@Roles(["admin", "moderator"])
	@Query(() => String)
	adminModeratorProtected(): string {
		return "admin or moderator ok";
	}

	@Query(() => ProtectedUserIdResult)
	protectedUserId(@Session() session: UserSession) {
		return {
			userId: session?.user?.id,
		};
	}
}

@ObjectType()
class Item {
	@Field()
	id!: string;
}

@Resolver(() => Item)
export class ItemResolver {
	@Query(() => [Item])
	items(): Item[] {
		return [{ id: "1" }, { id: "2" }, { id: "3" }];
	}

	@Mutation(() => Item)
	touchItem(): Item {
		return { id: "1" };
	}

	@ResolveField(() => String)
	label(@Parent() item: Item): string {
		return `item ${item.id}`;
	}
}
