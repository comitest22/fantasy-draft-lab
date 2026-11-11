import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface SurvivorPickEntry {
  id: string;
  lockedWeeks: number[];
  chosen: string[];
  startWeek: number;
}

export interface CheatSheetPrefs {
  picked: string[];
  highlighted: string[];
  mine: string[];
  boardsCollapsed?: boolean;
}

export interface TdStreakPrefs {
  used: string[];
  altUsed: string[];
  slots: Record<string, string>;
  locked: string[];
}

export interface IUserPrefsDoc extends Document {
  user: Types.ObjectId;
  survivorUsedWin: string[];
  survivorUsedLose: string[];
  survivorPicksWin: SurvivorPickEntry[];
  survivorPicksLose: SurvivorPickEntry[];
  tdStreak: TdStreakPrefs;
  cheatSheet: CheatSheetPrefs;
}

const userPrefsSchema = new Schema<IUserPrefsDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    survivorUsedWin: { type: [String], default: [] },
    survivorUsedLose: { type: [String], default: [] },
    survivorPicksWin: { type: Schema.Types.Mixed, default: [] },
    survivorPicksLose: { type: Schema.Types.Mixed, default: [] },
    tdStreak: {
      type: Schema.Types.Mixed,
      default: () => ({ used: [], altUsed: [], slots: {}, locked: [] }),
    },
    cheatSheet: {
      type: Schema.Types.Mixed,
      default: () => ({ picked: [], highlighted: [], mine: [], boardsCollapsed: false }),
    },
  },
  { timestamps: true }
);

const UserPrefsModel: Model<IUserPrefsDoc> = mongoose.model<IUserPrefsDoc>(
  'UserPrefs',
  userPrefsSchema
);
export default UserPrefsModel;
