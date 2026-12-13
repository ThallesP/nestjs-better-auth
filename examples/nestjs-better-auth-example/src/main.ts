import { NestFactory } from "@nestjs/core";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { AppModule } from "./app.module";

async function bootstrap() {
	const app = await NestFactory.create<NestFastifyApplication>(
		AppModule,
		new FastifyAdapter(),
		{
			cors: {
				origin: ["http://localhost:5173"],
				methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
				credentials: true,
			},
		},
	);

	const port = process.env.PORT ?? 5555;
	await app.listen(port, "0.0.0.0");
	console.log(`Server running on http://localhost:${port}`);
}

bootstrap();
