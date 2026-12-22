import { NextResponse, type NextRequest } from "next/server";

/** One shared password. Leads hold contact details, so production refuses to run without it. */
export function proxy(req: NextRequest) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password)
    return process.env.NODE_ENV === "production"
      ? new NextResponse("Set DASHBOARD_PASSWORD to use the dashboard.", { status: 503 })
      : NextResponse.next();
  if (req.headers.get("authorization") === `Basic ${btoa(`leads:${password}`)}`) return NextResponse.next();
  return new NextResponse("Sign in to see the leads.", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Leads"' } });
}
