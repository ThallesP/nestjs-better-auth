import { Module } from "@nestjs/common";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import { auth } from "./auth";
import { PokemonModule } from "./pokemon/pokemon.module";

@Module({
	imports: [AuthModule.forRoot({ auth }), PokemonModule],
})
export class AppModule {}
