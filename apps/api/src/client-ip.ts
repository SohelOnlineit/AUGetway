import type { Request } from "express";
import { clientAddressFrom } from "./limits";

function firstHeader(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? "").split(",")[0]?.trim() ?? "";
}

export { clientAddressFrom };

export function clientAddress(request: Pick<Request, "ip" | "socket" | "header"> | { socket?: { remoteAddress?: string }; header?: (name: string) => string | undefined; ip?: string }): string {
  const socketAddress = request.socket?.remoteAddress || "";
  const header = typeof request.header === "function" ? request.header.bind(request) : () => undefined;
  return clientAddressFrom(socketAddress, firstHeader(header("x-real-ip")), firstHeader(header("x-forwarded-for")));
}
