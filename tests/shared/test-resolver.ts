import {
	Field,
	Mutation,
	ObjectType,
	Parent,
	Query,
	ResolveField,
	Resolver,
} from "@nestjs/graphql";
import { Auth, OptionalAuth, Public, Roles } from "../../src/decorators.ts";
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
	@Public()
	@Query(() => String)
	publicHello(): string {
		return "ok";
	}

	@OptionalAuth()
	@Query(() => OptionalAuthenticatedResult)
	optionalAuthenticated(@Auth() session: UserSession) {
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
	protectedUserId(@Auth() session: UserSession) {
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
