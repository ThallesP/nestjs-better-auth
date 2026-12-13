import { Controller, Delete, Param, ParseIntPipe } from "@nestjs/common";
import { Auth, type AuthContext } from "@thallesp/nestjs-better-auth";
import { RemoveFromTeamService } from "../services";

@Controller("pokemon")
export class RemoveFromTeamController {
	constructor(private readonly removeFromTeamService: RemoveFromTeamService) {}

	@Delete("team/:pokemonId")
	handle(
		@Auth() auth: AuthContext<"session">,
		@Param("pokemonId", ParseIntPipe) pokemonId: number,
	) {
		const team = this.removeFromTeamService.execute(auth.user.id, pokemonId);
		return { message: "Pokemon removed from team", team };
	}
}
