import jwt from 'jsonwebtoken';

const DEFAULT_EXPIRES = '30d';

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET is not defined in environment variables.');
  }
  return secret;
}

export function signUserToken(userId: string): string {
  return jwt.sign({ user: { id: userId } }, getJwtSecret(), { expiresIn: DEFAULT_EXPIRES });
}

export function verifyUserToken(token: string): { user: { id: string } } {
  const decoded = jwt.verify(token, getJwtSecret()) as { user?: { id?: string } };
  if (!decoded?.user?.id) {
    throw new Error('Invalid token payload');
  }
  return { user: { id: decoded.user.id } };
}
