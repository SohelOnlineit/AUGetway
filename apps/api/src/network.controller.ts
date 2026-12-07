import { Controller, Get, Header, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { isLoopback } from "./limits";
import { PrismaService } from "./prisma.service";
import { clientAddress } from "./rate-limit";
import { networkMayEnter } from "./site-gate";

/**
 * The website asks this before it shows anything except a customer payment.
 * Only a call from this machine may name another address. A visitor's own header is ignored.
 */
@Controller("network")
export class NetworkGateController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("gate")
  @Header("Cache-Control", "no-store")
  async gate(@Req() request: Request, @Res() response: Response) {
    const seen = clientAddress(request);
    const named = request.header("x-visitor-ip")?.split(",")[0]?.trim() ?? "";
    const address = isLoopback(seen) && named ? named : seen;
    if (await networkMayEnter(this.prisma, address)) {
      response.status(204).end();
      return;
    }
    response.status(403).type("text/plain").send("This network is not allowed.");
  }
}
