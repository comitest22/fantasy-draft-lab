import type { Types } from 'mongoose';

export interface AuthUser {
  _id: Types.ObjectId;
  username: string;
  email: string;
  displayName: string;
}
