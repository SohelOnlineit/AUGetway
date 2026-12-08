import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { DESK_COOKIE, readCookie, tokenFingerprint } from "./desk-cookie";
import { deskSessionLifetimeOk, handsetMayCall, mainAdminMayUseDesk } from "./desk-rules";
import { PrismaService } from "./prisma.service";
import { tokenDevice } from "./desk-device";
import { currentRequest } from "./request-context";
import { sessionStamp } from "./session";

export type DeskSession = { sub: string; email: string; actor?: string; stamp?: string; epoch?: number; device: "desk" | "handset"; hid?: string };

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
      if (!deskSessionLifetimeOk(device, payload.exp, payload.iat)) throw new UnauthorizedException("Sign in required");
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
      if (!handsetMayCall(device, path)) throw new UnauthorizedException("This phone sign-in cannot open the desk");
      const mainAdmin = !user.deskId;
      let staffMust = false;
      if (device === "desk" && !mainAdmin && process.env.TWO_FACTOR_OFF !== "1") {
        const settings = await this.prisma.securitySettings.findUnique({ where: { id: "default" }, select: { requireStaffTwoFactor: true } });
        staffMust = settings?.requireStaffTwoFactor === true;
      }
      if (device === "desk" && (mainAdmin || staffMust) && process.env.TWO_FACTOR_OFF !== "1") {
        const second = await this.prisma.twoFactor.findUnique({ where: { userId: user.id }, select: { enabled: true } });
        if (!mainAdminMayUseDesk({ device, mainAdmin, staffToo: staffMust, twoFactorOn: second?.enabled === true, emergencyOff: false, path })) {
          throw new ForbiddenException("Turn on two-factor sign-in before using the desk.");
        }
      }
      if (device === "handset") {
        const info = currentRequest();
        if (info) {
          info.handsetCredential = tokenFingerprint(token);
          info.handsetIssuedAt = payload.iat ?? 0;
        }
      }
      const hid = device === "handset" && typeof payload.hid === "string" ? payload.hid : undefined;
      request.desk = { sub: deskId, email: payload.email, actor: user.id, stamp: payload.stamp, epoch: user.sessionEpoch, device, hid };
      return true;
    } catch (error) {
      // The two-factor lock is a 403. Turning it into 401 makes the website sign the person out,
      // the sign-in page sends them back, and the desk pages jump forever.
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException("Sign in required");
    }
  }
}
