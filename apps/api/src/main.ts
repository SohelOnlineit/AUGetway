import { Logger, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { json, urlencoded, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { needsPictureBody, pictureBodyLimit, smallBodyLimit } from "./body-limit";
import { PrismaService } from "./prisma.service";
import { clearDeskCookie, DESK_COOKIE, readCookie } from "./desk-cookie";
import { deskCookieIgnored, deskWriteAllowed, withoutCookie } from "./desk-rules";
import { isLoopback, normalizeAddress } from "./limits";
import { clientAddress } from "./rate-limit";
import { describeRequest, pickHostHeader, runWithRequest } from "./request-context";
import { customerApiPath, networkMayEnter } from "./site-gate";
import { SiteDomainService } from "./site-domain.service";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  // Only nginx on this machine may supply the visitor address. See client-ip.ts.
  app.set("trust proxy", "loopback");
  // Remember which website address this request came in on (pay.uniqbd.com, pay.amarpin.com, api.pay.amarpin.com),
  // so the brand and the payment links in the answer are those of that address. nginx sends the real Host header.
  app.use((request: Request, _response: Response, next: NextFunction) => {
    const address = pickHostHeader(request.headers.host, request.headers["x-forwarded-host"]);
    runWithRequest(describeRequest(address, request.protocol), next);
  });
  const smallJson = json({ limit: smallBodyLimit });
  const pictureJson = json({ limit: pictureBodyLimit });
  app.use((request: Request, response: Response, next: NextFunction) =>
    (needsPictureBody(request.method, request.path) ? pictureJson : smallJson)(request, response, next),
  );
  app.use(urlencoded({ extended: true, limit: "100kb" }));
  // The desk cookie is SameSite=Strict. This also refuses a state-changing request that
  // carries the cookie but comes from another site. The phone and shop keys do not send it.
  app.use((request: Request, response: Response, next: NextFunction) => {
    const peer = normalizeAddress(request.socket.remoteAddress || "");
    const forwardedHost = peer && isLoopback(peer) ? request.header("x-forwarded-host") : "";
    const hasDeskCookie = Boolean(readCookie(request.header("cookie"), DESK_COOKIE));
    // The phone app sends no Origin or Referer. An old desk cookie in its jar is dropped, not refused.
    if (deskCookieIgnored({
      method: request.method,
      hasDeskCookie,
      origin: request.header("origin"),
      referer: request.header("referer"),
    })) {
      const rest = withoutCookie(request.headers.cookie, DESK_COOKIE);
      if (rest) request.headers.cookie = rest;
      else delete request.headers.cookie;
      clearDeskCookie(response, request);
      next();
      return;
    }
    if (deskWriteAllowed({
      method: request.method,
      hasDeskCookie,
      origin: request.header("origin"),
      referer: request.header("referer"),
      host: request.header("host"),
      forwardedHost,
    })) {
      next();
      return;
    }
    response.status(403).json({ message: "This request was refused." });
  });
  // A customer paying, a shop using its key, and the phone app stay open. The front page, sign-in,
  // and the desk open only from the office block or an address saved under Allowed addresses.
  const prisma = app.get(PrismaService);
  app.use(async (request: Request, response: Response, next: NextFunction) => {
    const path = request.originalUrl || request.url || "/";
    if (customerApiPath(path)) {
      next();
      return;
    }
    try {
      if (await networkMayEnter(prisma, clientAddress(request))) {
        next();
        return;
      }
    } catch {
      // A failure here keeps the desk closed. Customer payment paths already returned above.
    }
    response.status(403).json({ message: "This network is not allowed." });
  });
  const config = app.get(ConfigService);

  app.setGlobalPrefix("api");
  // This API only returns JSON, so no page from it may load anything or be framed.
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    }),
  );
  // Everything here is private or changes by the second. No browser or proxy should keep a copy.
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  // The website calls the API on its own address, so CORS is only a safety net for a page on another address.
  // It lets in the origins in WEB_ORIGIN and every website address added on the Domains page.
  const listed = (config.get<string>("WEB_ORIGIN") ?? "http://127.0.0.1:3100").split(",").map((value) => value.trim().replace(/\/+$/, ""));
  const domains = app.get(SiteDomainService);
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) => {
      if (!origin || listed.includes(origin)) return callback(null, true);
      domains.allowsOrigin(origin).then((allowed) => callback(null, allowed), () => callback(null, false));
    },
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const port = Number(config.get("PORT") ?? 4100);
  await app.listen(port, "127.0.0.1");
  Logger.log(`AU-Getway API on http://127.0.0.1:${port}/api`, "Bootstrap");
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message);
  process.exit(1);
});
