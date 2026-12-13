import { Controller, Get } from "@nestjs/common";
import { Auth, type AuthContext } from "@thallesp/nestjs-better-auth";
import { GetTeamService } from "../services";

@Controller("pokemon")
export class GetMyTeamController {
	constructor(private readonly getTeamService: GetTeamService) {}

	@Get("team/my")
	handle(@Auth() auth: AuthContext<"session">) {
		return {
			user: auth.user.email,
			team: this.getTeamService.execute(auth.user.id),
		};
	}
}
