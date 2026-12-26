// Sesión: cookie httpOnly "lb_session" con el token que devuelve el API.
export const SESSION_COOKIE = "lb_session";
export const SESSION_DAYS = 30;

export function serverApiUrl(): string {
  return process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
}

export const isDemo = () => process.env.NEXT_PUBLIC_DEMO === "1";

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  };
}
