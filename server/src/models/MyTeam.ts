import mongoose, { Schema, Document, Model, Types } from 'mongoose';
import type { FantasyPlatform, MyTeamPlayer } from '../types';

export interface IMyTeamDoc extends Document {
  user: Types.ObjectId;
  season: number;
  platform?: FantasyPlatform;
  leagueId: number;
  teamId: number;
  teamName: string;
  importedAt: string;
  refreshedAt: string;
  players: MyTeamPlayer[];
}

const myTeamSchema = new Schema<IMyTeamDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    season: { type: Number, required: true },
    platform: { type: String, enum: ['espn', 'sleeper', 'cbs'] },
    leagueId: { type: Number, required: true },
    teamId: { type: Number, required: true },
    teamName: { type: String, required: true },
    importedAt: { type: String, required: true },
    refreshedAt: { type: String, required: true },
    players: { type: Schema.Types.Mixed, default: [] },
  },
  { timestamps: true }
);

myTeamSchema.index({ user: 1, season: 1 }, { unique: true });

const MyTeamModel: Model<IMyTeamDoc> = mongoose.model<IMyTeamDoc>('MyTeam', myTeamSchema);
export default MyTeamModel;
