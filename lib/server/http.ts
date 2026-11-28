import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { UserError } from "./orders";
import { allow, clientIp } from "./limits";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function handleError(e: unknown) {
  if (e instanceof UserError) return json({ error: e.message }, 400);
  if (e instanceof ZodError) return json({ error: e.issues[0]?.message ?? "Invalid request" }, 400);
  console.error(e);
  return json({ error: "Something went wrong on our side" }, 500);
}

export function limited(req: Request, bucket: string, max: number, windowMs = 60_000) {
  return allow(`${bucket}:${clientIp(req)}`, max, windowMs) ? null : json({ error: "Too many requests, slow down a little" }, 429);
}
