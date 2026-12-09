import { NextFunction, Request, Response } from 'express';
import User from '../models/User';
import type { AuthUser } from '../types/auth';
import { verifyUserToken } from '../utils/jwt';

export type AuthedRequest = Request & { user?: AuthUser };

async function loadUserFromAuthHeader(req: Request): Promise<AuthUser | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const decoded = verifyUserToken(token);
  const user = await User.findById(decoded.user.id).select('-password');
  if (!user) return null;
  return {
    _id: user._id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
  };
}

/** Require a valid JWT; attaches `req.user`. */
export async function protect(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await loadUserFromAuthHeader(req);
    if (!user) {
      res.status(401).json({ error: 'Not authorized. Please log in.' });
      return;
    }
    (req as AuthedRequest).user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Not authorized. Please log in.' });
  }
}

/** Attach `req.user` when a valid token is present; otherwise continue anonymously. */
export async function optionalProtect(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    (req as AuthedRequest).user = (await loadUserFromAuthHeader(req)) ?? undefined;
  } catch {
    (req as AuthedRequest).user = undefined;
  }
  next();
}

export function requireUserId(req: Request): string {
  const id = (req as AuthedRequest).user?._id?.toString();
  if (!id) throw new Error('Authenticated user required');
  return id;
}
