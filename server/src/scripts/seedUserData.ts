/**
 * One-time seed: copy disk drafts / league-config / my-team / ESPN secrets
 * into an existing BLITZ account (Mongo).
 *
 * Usage (from repo root):
 *   npm run migrate:seed-user -- --email you@example.com
 *   npm run migrate:seed-user -- --username yourname --force
 *   npm run migrate:seed-user -- --email you@example.com --prefs path/to/prefs.json
 *
 * Requires MONGODB_URI in repo-root .env. Does not create the user — sign up first.
 */
import fs from 'fs/promises';
import path from 'path';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/User';
import {
  countUserDrafts,
  writeDraft,
  writeEspnAuth,
  writeLeagueConfig,
  writeMyTeam,
  writeUserPrefs,
  type UserPrefsPayload,
} from '../data/userStore';
import {
  listDraftSeasons,
  listMyTeamSeasons,
  readDraft,
  readEspnAuth,
  readLeagueConfig,
  readMyTeam,
} from '../data/store';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  if (i < 0) return undefined;
  return process.argv[i + 1];
}

async function main() {
  let email = argValue('--email')?.trim().toLowerCase();
  let username = argValue('--username')?.trim();
  const prefsPath = argValue('--prefs');
  const force = process.argv.includes('--force');

  // PowerShell / nested npm often strip `--email` flags; allow a bare positional.
  const positional = process.argv.slice(2).find(
    (a) => a && !a.startsWith('-') && a !== 'migrate:seed-user'
  );
  if (!email && !username && positional) {
    if (positional.includes('@')) email = positional.toLowerCase();
    else username = positional;
  }

  if (!email && !username) {
    console.error('Provide --email or --username for the target account.');
    process.exit(1);
  }

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    console.error('MONGODB_URI is required in .env');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const user = await User.findOne(email ? { email } : { username });
  if (!user) {
    console.error('User not found. Sign up in the app first, then re-run this script.');
    process.exit(1);
  }

  const userId = user._id.toString();
  const draftCount = await countUserDrafts(userId);
  if (draftCount > 0 && !force) {
    console.error(
      `User already has ${draftCount} draft(s). Pass --force to overwrite/merge from disk.`
    );
    process.exit(1);
  }

  const config = await readLeagueConfig();
  await writeLeagueConfig(userId, config);
  console.log('Seeded league config');

  const seasons = await listDraftSeasons();
  for (const season of seasons) {
    const draft = await readDraft(season);
    if (!draft) continue;
    await writeDraft(userId, draft);
    console.log(`Seeded draft ${season}`);
  }

  const teamSeasons = await listMyTeamSeasons();
  for (const season of teamSeasons) {
    const team = await readMyTeam(season);
    if (!team) continue;
    await writeMyTeam(userId, team);
    console.log(`Seeded my-team ${season}`);
  }

  const espn = await readEspnAuth();
  if (espn) {
    await writeEspnAuth(userId, espn);
    console.log('Seeded ESPN auth cookies');
  }

  if (prefsPath) {
    const raw = await fs.readFile(path.resolve(prefsPath), 'utf-8');
    const prefs = JSON.parse(raw) as Partial<UserPrefsPayload>;
    await writeUserPrefs(userId, prefs);
    console.log(`Seeded prefs from ${prefsPath}`);
  }

  console.log(`Done. Seeded account ${user.username} <${user.email}>.`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
