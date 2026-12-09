import mongoose, { Schema, Document, Model, Types } from 'mongoose';
import type { LeagueConfig as LeagueConfigShape } from '../types';

export interface ILeagueConfigDoc extends Document {
  user: Types.ObjectId;
  leagueSize: number;
  scoring: 'ppr' | 'half-ppr' | 'standard';
  draftType: 'snake';
  rounds: number;
  goodEraEnd: number;
  badEraStart: number;
  upcomingDraftSlot?: number;
  roster?: LeagueConfigShape['roster'];
  seasons: LeagueConfigShape['seasons'];
}

const leagueConfigSchema = new Schema<ILeagueConfigDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    leagueSize: { type: Number, required: true, default: 10 },
    scoring: { type: String, enum: ['ppr', 'half-ppr', 'standard'], default: 'ppr' },
    draftType: { type: String, enum: ['snake'], default: 'snake' },
    rounds: { type: Number, required: true, default: 14 },
    goodEraEnd: { type: Number, required: true, default: 2021 },
    badEraStart: { type: Number, required: true, default: 2022 },
    upcomingDraftSlot: { type: Number },
    roster: { type: Schema.Types.Mixed },
    seasons: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

const LeagueConfigModel: Model<ILeagueConfigDoc> = mongoose.model<ILeagueConfigDoc>(
  'LeagueConfig',
  leagueConfigSchema
);
export default LeagueConfigModel;
