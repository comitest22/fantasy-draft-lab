import './types/expressAugment';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import draftsRouter from './routes/drafts';
import analysisRouter from './routes/analysis';
import teamRouter from './routes/team';
import authRouter from './routes/auth';
import prefsRouter from './routes/prefs';
import { connectMongo } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'https://fantasy-draft-lab.vercel.app',
  'https://dontsuckatfantasydrafts.vercel.app',
];

const VERCEL_PREVIEW_REGEX =
  /^https:\/\/(fantasy-draft-lab|dontsuckatfantasydrafts)(-[\w-]+)?-[\w-]+\.vercel\.app$/;

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin) || VERCEL_PREVIEW_REGEX.test(origin)) {
        return callback(null, true);
      }
      console.warn(`[CORS] Blocked origin: ${origin}`);
      return callback(new Error('Not allowed by CORS'));
    },
    allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization'],
  })
);
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'dontsuckatfantasydrafts' });
});

app.use('/api/auth', authRouter);
app.use('/api/prefs', prefsRouter);
app.use('/api/drafts', draftsRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/team', teamRouter);

async function start() {
  await connectMongo();
  app.listen(PORT, () => {
    console.log(`BLITZ server running on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('[server] failed to start:', err);
  process.exit(1);
});

export default app;
