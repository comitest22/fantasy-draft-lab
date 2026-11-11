import { Router, Request, Response } from 'express';
import User from '../models/User';
import { protect, type AuthedRequest } from '../middleware/authMiddleware';
import { signUserToken } from '../utils/jwt';

const router = Router();

function publicUser(user: {
  _id: { toString(): string };
  username: string;
  email: string;
  displayName: string;
}) {
  return {
    id: user._id.toString(),
    username: user.username,
    email: user.email,
    displayName: user.displayName,
  };
}

router.post('/signup', async (req: Request, res: Response) => {
  try {
    const username = String(req.body?.username ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const displayName = String(req.body?.displayName ?? '').trim() || username;
    const password = String(req.body?.password ?? '');

    if (!username || !email || !password) {
      res.status(400).json({ error: 'Username, email, and password are required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const existing = await User.findOne({
      $or: [{ email }, { username }],
    });
    if (existing) {
      res.status(400).json({ error: 'An account with that email or username already exists.' });
      return;
    }

    const user = await User.create({ username, email, displayName, password });
    const token = signUserToken(user._id.toString());
    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.post('/login', async (req: Request, res: Response) => {
  try {
    const login = String(req.body?.email ?? req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!login || !password) {
      res.status(400).json({ error: 'Email/username and password are required.' });
      return;
    }

    const user = await User.findOne({
      $or: [{ email: login.toLowerCase() }, { username: login }],
    }).select('+password');

    if (!user || !(await user.comparePassword(password))) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const token = signUserToken(user._id.toString());
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get('/me', protect, async (req: Request, res: Response) => {
  try {
    const user = (req as AuthedRequest).user;
    if (!user) {
      res.status(401).json({ error: 'Not authorized. Please log in.' });
      return;
    }
    res.json({ user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
