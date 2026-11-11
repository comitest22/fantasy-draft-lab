import { Router, Request, Response } from 'express';
import { protect, requireUserId } from '../middleware/authMiddleware';
import { readUserPrefs, writeUserPrefs } from '../data/userStore';

const router = Router();

router.use(protect);

router.get('/', async (req: Request, res: Response) => {
  try {
    const prefs = await readUserPrefs(requireUserId(req));
    res.json(prefs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.put('/', async (req: Request, res: Response) => {
  try {
    const prefs = await writeUserPrefs(requireUserId(req), req.body ?? {});
    res.json(prefs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
