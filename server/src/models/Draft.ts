import mongoose, { Schema, Document, Model, Types } from 'mongoose';
import type { DraftPick } from '../types';

export interface IDraftDoc extends Document {
  user: Types.ObjectId;
  season: number;
  leagueSize: number;
  rounds: number;
  picks: DraftPick[];
  fantasyTeamNames: string[];
  importedAt: string;
}

const draftSchema = new Schema<IDraftDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    season: { type: Number, required: true },
    leagueSize: { type: Number, required: true },
    rounds: { type: Number, required: true },
    picks: { type: Schema.Types.Mixed, default: [] },
    fantasyTeamNames: { type: [String], default: [] },
    importedAt: { type: String, required: true },
  },
  { timestamps: true }
);

draftSchema.index({ user: 1, season: 1 }, { unique: true });

const DraftModel: Model<IDraftDoc> = mongoose.model<IDraftDoc>('Draft', draftSchema);
export default DraftModel;
