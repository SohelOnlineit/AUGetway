import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { DESK_COOKIE, readCookie, tokenFingerprint } from "./desk-cookie";
import { PrismaService } from "./prisma.service";
import { tokenDevice } from "./desk-device";
import { currentRequest } from "./request-context";
import { sessionStamp } from "./session";

export type DeskSession = { sub: string; email: string; actor?: string; stamp?: string; epoch?: number; device: "desk" | "handset" };

const DESK_MAX_LIFE_SECONDS = 12 * 60 * 60;

@Injectable()
export class DeskGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { desk?: DeskSession }>();
    const header = request.header("authorization") ?? "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const cookie = readCookie(request.header("cookie"), DESK_COOKIE);
    const token = bearer || cookie;
    if (!token) throw new UnauthorizedException("Sign in required");
    try {
      const payload = await this.jwt.verifyAsync<DeskSession & { exp?: number; iat?: number }>(token);
      const actor = payload.actor || payload.sub;
      if (!actor || !payload.stamp) throw new UnauthorizedException("Sign in required");
      const device = tokenDevice(payload);
      const life = (payload.exp ?? 0) - (payload.iat ?? 0);
      if (device === "desk" && life > DESK_MAX_LIFE_SECONDS) throw new UnauthorizedException("Sign in required");
      const user = await this.prisma.deskUser.findUnique({
        where: { id: actor },
        select: { id: true, deskId: true, passwordHash: true, sessionEpoch: true },
      });
      const deskId = user ? user.deskId ?? user.id : "";
      if (!user || payload.stamp !== sessionStamp(user.passwordHash) || payload.sub !== deskId) {
        throw new UnauthorizedException("Sign in required");
      }
      if (device === "desk" && (payload.epoch ?? 0) !== user.sessionEpoch) throw new UnauthorizedException("Sign in required");
      const path = (request.originalUrl || request.url || "").split("?")[0] ?? "";
      if (device === "handset" && !path.includes("/handset/")) {
        throw new UnauthorizedException("This phone sign-in cannot open the desk");
      }
      if (device === "handset") {
        const info = currentRequest();
        if (info) {
          info.handsetCredential = tokenFingerprint(token);
          info.handsetIssuedAt = payload.iat ?? 0;
        }
      }
      request.desk = { sub: deskId, email: payload.email, actor: user.id, stamp: payload.stamp, epoch: user.sessionEpoch, device };
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException("Sign in required");
    }
  }
}
