import { Router, Request, Response } from 'express';
import multer from 'multer';
import {
  listDraftSeasons,
  readDraft,
  writeDraft,
  deleteDraft,
  readLeagueConfig,
  writeLeagueConfig,
} from '../data/userStore';
import { parseEspnDocxBuffer } from '../parsers/parseDocx';
import { analyzeSeason } from '../analysis/eraCompare';
import { protect, requireUserId } from '../middleware/authMiddleware';
import type { LeagueConfig, SeasonConfig } from '../types';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const router = Router();
router.use(protect);

router.get('/', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const seasons = await listDraftSeasons(userId);
    const config = await readLeagueConfig(userId);
    res.json({ seasons, config });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get('/config/league', async (req: Request, res: Response) => {
  try {
    const config = await readLeagueConfig(requireUserId(req));
    res.json(config);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.put('/config', async (req: Request, res: Response) => {
  try {
    const config = req.body as LeagueConfig;
    await writeLeagueConfig(requireUserId(req), config);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get('/:season', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const season = parseInt(req.params.season, 10);
    if (Number.isNaN(season)) {
      res.status(400).json({ error: 'Invalid season' });
      return;
    }
    const draft = await readDraft(userId, season);
    if (!draft) {
      res.status(404).json({ error: 'Draft not found' });
      return;
    }
    const config = await readLeagueConfig(userId);
    const analysis = await analyzeSeason(draft, config);
    res.json({ draft, analysis });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.delete('/:season', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const season = parseInt(req.params.season, 10);
    if (Number.isNaN(season)) {
      res.status(400).json({ error: 'Invalid season' });
      return;
    }

    const existing = await readDraft(userId, season);
    if (!existing) {
      res.status(404).json({ error: 'Draft not found' });
      return;
    }

    const deleted = await deleteDraft(userId, season);
    if (!deleted) {
      res.status(500).json({ error: 'Failed to delete draft' });
      return;
    }

    res.json({ ok: true, season });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.post('/import/preview', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    const season = parseInt(String(req.body.season), 10);
    if (Number.isNaN(season)) {
      res.status(400).json({ error: 'Season is required' });
      return;
    }
    const config = await readLeagueConfig(requireUserId(req));
    const { draft, errors, warnings } = await parseEspnDocxBuffer(
      req.file.buffer,
      season,
      config.leagueSize
    );
    res.json({ draft, errors, warnings });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.post('/import/confirm', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const { draft, userTeamName, finalStanding, notes } = req.body;
    if (!draft?.season) {
      res.status(400).json({ error: 'Draft payload required' });
      return;
    }
    await writeDraft(userId, draft);
    const config = await readLeagueConfig(userId);
    const seasonKey = String(draft.season);
    const seasonConfig: SeasonConfig = {
      ...(config.seasons[seasonKey] ?? {}),
      ...(userTeamName ? { userTeamName } : {}),
      ...(finalStanding != null ? { finalStanding: Number(finalStanding) } : {}),
      ...(notes ? { notes } : {}),
    };
    config.seasons[seasonKey] = seasonConfig;
    await writeLeagueConfig(userId, config);
    res.json({ ok: true, season: draft.season });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
