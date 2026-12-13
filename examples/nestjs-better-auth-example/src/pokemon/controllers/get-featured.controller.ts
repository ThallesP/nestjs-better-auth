import { Controller, Get } from "@nestjs/common";
import {
	Auth,
	type AuthContext,
	OptionalAuth,
} from "@thallesp/nestjs-better-auth";
import { GetPokemonByIdService } from "../services";

@Controller("pokemon")
export class GetFeaturedController {
	constructor(private readonly getPokemonByIdService: GetPokemonByIdService) {}

	@OptionalAuth()
	@Get("featured/random")
	async handle(@Auth() auth: AuthContext<"session"> | null) {
		const randomId = Math.floor(Math.random() * 151) + 1;
		const pokemon = await this.getPokemonByIdService.execute(randomId);

		if (auth) {
			return {
				message: `Hey ${auth.user.email}, check out ${pokemon.name}!`,
				pokemon,
			};
		}
		return {
			message: "Sign in to save Pokemon to your team!",
			pokemon,
		};
	}
}
