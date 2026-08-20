import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { AppDatabase } from "./db";
import { hashPassword } from "./password";
import { loginInputSchema } from "../shared/contracts";
import { AppError } from "./errors";
import { parseInput } from "./validation";

export type UserRole = "boss" | "staff";

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  departmentId: number | null;
  departmentName: string | null;
}

interface AccountRow {
  id: number;
  username: string;
  password_hash: string;
  display_name: string;
  role: UserRole;
  department_id: number | null;
  departmentName: string | null;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

const SESSION_COOKIE = "warehouse_session";
const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

const sessions = new Map<string, { user: AuthUser; expiresAt: number }>();

export interface TokenLoginResponse {
  user: AuthUser;
  accessToken: string;
  expiresIn: number;
}

export function getCurrentSession(req: Request, res: Response) {
  res.json({ user: getUserFromRequest(req) });
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const { user, accessToken } = await createAuthenticatedSession(req);
    const token = accessToken;
    setSessionCookie(res, token);
    res.json({ user });
  } catch (error) {
    next(error);
  }
}

/**
 * Issues a bearer token for clients that cannot reliably use browser cookies,
 * including the WeChat mini program. Tokens have the same eight-hour lifetime
 * and invalidation behavior as browser sessions.
 */
export async function loginWithToken(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const tokenLogin = await createAuthenticatedSession(req);
    res.json(tokenLogin);
  } catch (error) {
    next(error);
  }
}

export function logout(req: Request, res: Response) {
  const token = getBearerToken(req) ?? getCookie(req, SESSION_COOKIE);
  if (token) sessions.delete(token);
  clearSessionCookie(res);
  res.json({ ok: true });
}

export function clearSessionsForUser(userId: number) {
  for (const [token, session] of sessions) {
    if (session.user.id === userId) sessions.delete(token);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = getUserFromRequest(req);
  if (!user) {
    next(new AppError(401, "请先登录"));
    return;
  }

  req.authUser = user;
  next();
}

export function requireRole(role: UserRole) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (req.authUser?.role !== role) {
      next(new AppError(403, "当前账号无权查看流水"));
      return;
    }

    next();
  };
}

export function requireWritableUser(req: Request) {
  if (!req.authUser) throw new AppError(401, "请先登录");
  if (req.authUser.role === "boss")
    throw new AppError(403, "老板账号仅用于查看和导出");
  if (!req.authUser.departmentId) throw new AppError(403, "当前账号未绑定部门");
  return req.authUser;
}

function getUserFromRequest(req: Request): AuthUser | null {
  const token = getBearerToken(req) ?? getCookie(req, SESSION_COOKIE);
  if (!token) return null;

  const session = sessions.get(token);
  if (!session) return null;

  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }

  return session.user;
}

async function createAuthenticatedSession(
  req: Request,
): Promise<TokenLoginResponse> {
  const { username, password } = parseInput(loginInputSchema, req.body);
  const db = req.app.locals.db as AppDatabase | undefined;
  if (!db) throw new AppError(500, "数据库未初始化");

  const account = await db
    .prepare(
      `
      SELECT
        u.id,
        u.username,
        u.password_hash,
        u.display_name,
        u.role,
        u.department_id,
        d.name AS departmentName
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.username = ? AND u.active = 1
    `,
    )
    .get<AccountRow>(username);

  if (
    !account ||
    !constantTimeTextEqual(hashPassword(password), account.password_hash)
  ) {
    throw new AppError(401, "用户名或密码错误");
  }

  const user: AuthUser = {
    id: Number(account.id),
    username: account.username,
    displayName: account.display_name,
    role: account.role,
    departmentId:
      account.department_id === null ? null : Number(account.department_id),
    departmentName: account.departmentName,
  };
  const accessToken = randomUUID();
  sessions.set(accessToken, {
    user,
    expiresAt: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  });

  return { user, accessToken, expiresIn: SESSION_MAX_AGE_SECONDS };
}

function getBearerToken(req: Request): string | null {
  const authorization = req.headers.authorization;
  if (!authorization) return null;

  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() || null;
}

function getCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;

  for (const cookie of cookieHeader.split(";")) {
    const [rawKey, ...rawValue] = cookie.trim().split("=");
    if (rawKey === name) return decodeURIComponent(rawValue.join("="));
  }

  return null;
}

function setSessionCookie(res: Response, token: string) {
  const secure =
    process.env.COOKIE_SECURE === undefined
      ? process.env.NODE_ENV === "production"
      : process.env.COOKIE_SECURE === "true";
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`,
  );
}

function clearSessionCookie(res: Response) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
}

function constantTimeTextEqual(value: string, expected: string) {
  const valueBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);

  return (
    valueBuffer.length === expectedBuffer.length &&
    timingSafeEqual(valueBuffer, expectedBuffer)
  );
}
