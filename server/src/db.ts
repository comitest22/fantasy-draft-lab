import mongoose from 'mongoose';

export async function connectMongo(): Promise<void> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error('MONGODB_URI is required. Set it in .env or the host environment.');
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  console.log(`[mongo] connected (${mongoose.connection.name || 'db'})`);
}
