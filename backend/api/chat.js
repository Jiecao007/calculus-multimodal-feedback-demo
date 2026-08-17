// Serverless wrapper (CORS + method gate) around handleChat for POST /api/chat.
import { handleChat } from './_handlers.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const out = await handleChat(req.body);
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
