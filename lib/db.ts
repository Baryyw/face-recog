import { promises as fs } from "fs";
import path from "path";

// CATATAN: Penyimpanan berbasis file JSON ini hanya untuk demo/prototype.
// Untuk produksi, ganti dengan database sungguhan (Postgres, dsb),
// dan JANGAN simpan descriptor mentah tanpa enkripsi/keamanan tambahan
// karena descriptor wajah adalah data biometrik yang sensitif.

export type StoredUser = {
  username: string;
  descriptor: number[]; // 128-d face descriptor dari face-api.js
  createdAt: string;
};

const DB_PATH = path.join(process.cwd(), "data", "users.json");

async function ensureDbFile() {
  try {
    await fs.access(DB_PATH);
  } catch {
    await fs.mkdir(path.dirname(DB_PATH), { recursive: true });
    await fs.writeFile(DB_PATH, "[]", "utf-8");
  }
}

export async function getAllUsers(): Promise<StoredUser[]> {
  await ensureDbFile();
  const raw = await fs.readFile(DB_PATH, "utf-8");
  try {
    return JSON.parse(raw) as StoredUser[];
  } catch {
    return [];
  }
}

export async function findUserByUsername(username: string): Promise<StoredUser | undefined> {
  const users = await getAllUsers();
  return users.find((u) => u.username.toLowerCase() === username.toLowerCase());
}

export async function saveUser(user: StoredUser): Promise<void> {
  const users = await getAllUsers();
  users.push(user);
  await fs.writeFile(DB_PATH, JSON.stringify(users, null, 2), "utf-8");
}

/** Euclidean distance antar dua descriptor 128-d. Semakin kecil = semakin mirip. */
export function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += (a[i] - b[i]) ** 2;
  }
  return Math.sqrt(sum);
}
