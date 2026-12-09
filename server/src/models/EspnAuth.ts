import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IEspnAuthDoc extends Document {
  user: Types.ObjectId;
  espnS2: string;
  swid: string;
}

const espnAuthSchema = new Schema<IEspnAuthDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    espnS2: { type: String, required: true },
    swid: { type: String, required: true },
  },
  { timestamps: true }
);

const EspnAuthModel: Model<IEspnAuthDoc> = mongoose.model<IEspnAuthDoc>('EspnAuth', espnAuthSchema);
export default EspnAuthModel;
